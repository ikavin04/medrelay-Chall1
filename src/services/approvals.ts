import { and, eq, inArray, sql } from "drizzle-orm";
import { withDbTransaction } from "@/database";
import {
  auditLogs,
  facilities,
  inventoryBatches,
  inventoryMovements,
  medicines,
  procurementRecommendations,
  stockoutPredictions,
  transferAllocations,
  transferProposals,
} from "@/database/schema";
import { type AuthenticatedSessionUser } from "@/lib/auth";
import { computeUsableQuantity, verifyBatchPreservation } from "@/lib/inventory";
import { recomputeAffectedPairs, type DbOrTx } from "@/services/pipeline";

type ProposalRow = typeof transferProposals.$inferSelect;
type MedicineRow = typeof medicines.$inferSelect;
type BatchRow = typeof inventoryBatches.$inferSelect;
type AllocationRow = typeof transferAllocations.$inferSelect;

interface PlannedBatchTransfer {
  batch: BatchRow;
  qty: number;
}

interface TransferredBatchSummary {
  sourceBatchNumber: string;
  destBatchNumber: string;
  quantity: number;
  expiryDate: string;
}

export class ApprovalWorkflowError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string
  ) {
    super(message);
    this.name = "ApprovalWorkflowError";
  }
}

export interface TransferDecisionParams {
  proposalId: number;
  action: "approve" | "reject" | "modify";
  modifiedQuantity?: number;
  reason: string;
  actor: AuthenticatedSessionUser;
  idempotencyKey?: string;
}

async function rejectProposalInTx(
  tx: DbOrTx,
  proposal: ProposalRow,
  previousState: Record<string, unknown>,
  params: TransferDecisionParams
) {
  const [updated] = await tx
    .update(transferProposals)
    .set({
      status: "rejected",
      approvedQuantity: null,
      rejectionOrDecisionReason: params.reason,
      idempotencyKey: params.idempotencyKey ?? null,
      decidedByUserId: params.actor.userId,
      decidedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(transferProposals.id, proposal.id))
    .returning();

  await recomputeAffectedPairs(tx, [
    { facilityId: proposal.sourceFacilityId, medicineId: proposal.medicineId },
    {
      facilityId: proposal.destinationFacilityId,
      medicineId: proposal.medicineId,
    },
  ]);

  await tx.insert(auditLogs).values({
    entityType: "TRANSFER_PROPOSAL",
    entityId: proposal.proposalCode,
    action: "REJECT_TRANSFER",
    actorUserId: params.actor.userId,
    actorRole: params.actor.role,
    reason: params.reason,
    previousState,
    newState: {
      status: "rejected",
      reason: params.reason,
    },
  });

  return { proposal: updated!, idempotentReplay: false };
}

async function loadAndValidateTransferContext(
  tx: DbOrTx,
  proposal: ProposalRow,
  targetQuantity: number
): Promise<{ medicine: MedicineRow; sourceBatches: BatchRow[] }> {
  const [medicine] = await tx
    .select()
    .from(medicines)
    .where(eq(medicines.id, proposal.medicineId))
    .limit(1);
  const [destFacility] = await tx
    .select()
    .from(facilities)
    .where(eq(facilities.id, proposal.destinationFacilityId))
    .limit(1);
  const [destStockout] = await tx
    .select()
    .from(stockoutPredictions)
    .where(
      and(
        eq(stockoutPredictions.facilityId, proposal.destinationFacilityId),
        eq(stockoutPredictions.medicineId, proposal.medicineId)
      )
    )
    .limit(1);
  const [sourceStockout] = await tx
    .select()
    .from(stockoutPredictions)
    .where(
      and(
        eq(stockoutPredictions.facilityId, proposal.sourceFacilityId),
        eq(stockoutPredictions.medicineId, proposal.medicineId)
      )
    )
    .limit(1);

  if (!medicine || !destFacility) {
    throw new ApprovalWorkflowError(
      400,
      "Proposal references invalid facility or medicine."
    );
  }

  if (
    medicine.storageRequirement !== "ambient" &&
    !destFacility.hasColdChain
  ) {
    throw new ApprovalWorkflowError(
      409,
      `Destination ${destFacility.code} lacks cold-chain storage for ${medicine.sku}.`
    );
  }

  if (!destStockout || Number(destStockout.forecastDailyDemand) <= 0) {
    throw new ApprovalWorkflowError(
      409,
      "Destination facility no longer shows active demand for this medicine."
    );
  }

  await tx.execute(
    sql`SELECT id FROM inventory_batches WHERE facility_id = ${proposal.sourceFacilityId} AND medicine_id = ${proposal.medicineId} FOR UPDATE`
  );

  const sourceBatches = await tx
    .select()
    .from(inventoryBatches)
    .where(
      and(
        eq(inventoryBatches.facilityId, proposal.sourceFacilityId),
        eq(inventoryBatches.medicineId, proposal.medicineId)
      )
    );

  sourceBatches.sort((a, b) => a.expiryDate.localeCompare(b.expiryDate));

  const totalSourceUsable = sourceBatches.reduce(
    (sum, b) =>
      sum + computeUsableQuantity(b.onHandQuantity, b.reservedQuantity),
    0
  );

  const donorSafetyReserve = Math.max(
    sourceStockout?.safetyStockUnits ?? 0,
    Math.ceil(Number(sourceStockout?.forecastDailyDemand ?? 0) * 14)
  );

  if (totalSourceUsable - targetQuantity < donorSafetyReserve) {
    throw new ApprovalWorkflowError(
      409,
      `Approval rejected: transferring ${targetQuantity} units would violate donor safety reserve (${donorSafetyReserve} units). Max transferable is ${Math.max(0, totalSourceUsable - donorSafetyReserve)} units.`
    );
  }

  return { medicine, sourceBatches };
}

function buildFeFoExecutionPlan(
  sourceBatches: BatchRow[],
  existingAllocs: AllocationRow[],
  targetQuantity: number,
  action: "approve" | "modify"
): PlannedBatchTransfer[] {
  const batchById = new Map(sourceBatches.map((b) => [b.id, b]));
  const executionPlan: PlannedBatchTransfer[] = [];
  let remaining = targetQuantity;

  if (action === "approve" && existingAllocs.length > 0) {
    for (const alloc of existingAllocs) {
      if (remaining <= 0) break;
      const b = batchById.get(alloc.batchId);
      if (!b) continue;
      const usable = computeUsableQuantity(b.onHandQuantity, b.reservedQuantity);
      const take = Math.min(usable, alloc.allocatedQuantity, remaining);
      if (take > 0) {
        executionPlan.push({ batch: b, qty: take });
        remaining -= take;
      }
    }
  }

  if (remaining > 0) {
    const alreadyPlanned = new Map(executionPlan.map((e) => [e.batch.id, e.qty]));
    for (const b of sourceBatches) {
      if (remaining <= 0) break;
      const usable =
        computeUsableQuantity(b.onHandQuantity, b.reservedQuantity) -
        (alreadyPlanned.get(b.id) ?? 0);
      const take = Math.min(usable, remaining);
      if (take > 0) {
        const existingIdx = executionPlan.findIndex((e) => e.batch.id === b.id);
        if (existingIdx >= 0) {
          executionPlan[existingIdx]!.qty += take;
        } else {
          executionPlan.push({ batch: b, qty: take });
        }
        remaining -= take;
      }
    }
  }

  if (remaining > 0) {
    throw new ApprovalWorkflowError(
      409,
      `Insufficient usable batch inventory at source facility for ${targetQuantity} units.`
    );
  }

  return executionPlan;
}

async function executeBatchTransfersInTx(
  tx: DbOrTx,
  proposal: ProposalRow,
  medicine: MedicineRow,
  executionPlan: PlannedBatchTransfer[],
  actorUserId: number
): Promise<TransferredBatchSummary[]> {
  const transferredBatchDetails: TransferredBatchSummary[] = [];

  for (const { batch, qty } of executionPlan) {
    const newSourceOnHand = batch.onHandQuantity - qty;
    const newSourceUsable = computeUsableQuantity(
      newSourceOnHand,
      batch.reservedQuantity
    );

    await tx
      .update(inventoryBatches)
      .set({ onHandQuantity: newSourceOnHand, updatedAt: new Date() })
      .where(eq(inventoryBatches.id, batch.id));

    await tx.insert(inventoryMovements).values({
      batchId: batch.id,
      facilityId: proposal.sourceFacilityId,
      medicineId: proposal.medicineId,
      movementType: "transfer_out",
      quantityDelta: -qty,
      reservedDelta: 0,
      incomingDelta: 0,
      onHandAfter: newSourceOnHand,
      reservedAfter: batch.reservedQuantity,
      usableAfter: newSourceUsable,
      referenceType: "TRANSFER_PROPOSAL",
      referenceId: proposal.proposalCode,
      actorUserId,
      note: `Simulated transfer out to destination facility #${proposal.destinationFacilityId}`,
    });

    const destBatchNumber = `${batch.batchNumber}-XFER-${proposal.id}`;
    const preservationCheck = verifyBatchPreservation(
      {
        medicineId: batch.medicineId,
        strength: batch.strength,
        formulation: batch.formulation,
        expiryDate: batch.expiryDate,
        storageRequirement: batch.storageRequirement,
      },
      {
        medicineId: medicine.id,
        strength: medicine.strength,
        formulation: medicine.formulation,
        expiryDate: batch.expiryDate,
        storageRequirement: batch.storageRequirement,
      }
    );

    if (!preservationCheck.valid) {
      throw new ApprovalWorkflowError(
        409,
        `Batch preservation failure: ${preservationCheck.mismatchReasons.join(", ")}`
      );
    }

    const [destBatch] = await tx
      .insert(inventoryBatches)
      .values({
        batchNumber: destBatchNumber,
        facilityId: proposal.destinationFacilityId,
        medicineId: proposal.medicineId,
        originBatchId: batch.originBatchId ?? batch.id,
        strength: batch.strength,
        formulation: batch.formulation,
        storageRequirement: batch.storageRequirement,
        onHandQuantity: qty,
        reservedQuantity: 0,
        confirmedIncomingQuantity: 0,
        expiryDate: batch.expiryDate,
      })
      .returning();

    await tx.insert(inventoryMovements).values({
      batchId: destBatch!.id,
      facilityId: proposal.destinationFacilityId,
      medicineId: proposal.medicineId,
      movementType: "transfer_in",
      quantityDelta: qty,
      reservedDelta: 0,
      incomingDelta: 0,
      onHandAfter: qty,
      reservedAfter: 0,
      usableAfter: qty,
      referenceType: "TRANSFER_PROPOSAL",
      referenceId: proposal.proposalCode,
      actorUserId,
      note: `Simulated transfer in preserving origin batch ${batch.batchNumber} (expiry ${batch.expiryDate})`,
    });

    transferredBatchDetails.push({
      sourceBatchNumber: batch.batchNumber,
      destBatchNumber,
      quantity: qty,
      expiryDate: batch.expiryDate,
    });
  }

  return transferredBatchDetails;
}

async function executeApproveOrModifyInTx(
  tx: DbOrTx,
  proposal: ProposalRow,
  previousState: Record<string, unknown>,
  params: TransferDecisionParams
) {
  const targetQuantity =
    params.action === "modify"
      ? params.modifiedQuantity!
      : proposal.proposedQuantity;

  if (!Number.isInteger(targetQuantity) || targetQuantity <= 0) {
    throw new ApprovalWorkflowError(
      400,
      "Transfer quantity must be a positive integer."
    );
  }

  const { medicine, sourceBatches } = await loadAndValidateTransferContext(
    tx,
    proposal,
    targetQuantity
  );

  const existingAllocs = await tx
    .select()
    .from(transferAllocations)
    .where(eq(transferAllocations.transferProposalId, proposal.id));

  const executionPlan = buildFeFoExecutionPlan(
    sourceBatches,
    existingAllocs,
    targetQuantity,
    params.action === "modify" ? "modify" : "approve"
  );

  if (params.action === "modify") {
    await tx
      .delete(transferAllocations)
      .where(eq(transferAllocations.transferProposalId, proposal.id));
    await tx.insert(transferAllocations).values(
      executionPlan.map(({ batch, qty }) => ({
        transferProposalId: proposal.id,
        batchId: batch.id,
        batchNumber: batch.batchNumber,
        medicineId: batch.medicineId,
        strength: batch.strength,
        formulation: batch.formulation,
        storageRequirement: batch.storageRequirement,
        batchExpiryDate: batch.expiryDate,
        allocatedQuantity: qty,
      }))
    );
  }

  const transferredBatchDetails = await executeBatchTransfersInTx(
    tx,
    proposal,
    medicine,
    executionPlan,
    params.actor.userId
  );

  const finalStatus = params.action === "modify" ? "modified" : "approved";
  const [updatedProposal] = await tx
    .update(transferProposals)
    .set({
      status: finalStatus,
      approvedQuantity: targetQuantity,
      rejectionOrDecisionReason: params.reason,
      idempotencyKey: params.idempotencyKey ?? null,
      decidedByUserId: params.actor.userId,
      decidedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(transferProposals.id, proposal.id))
    .returning();

  const pipelineSummary = await recomputeAffectedPairs(tx, [
    { facilityId: proposal.sourceFacilityId, medicineId: proposal.medicineId },
    {
      facilityId: proposal.destinationFacilityId,
      medicineId: proposal.medicineId,
    },
  ]);

  const [updatedDestStockout] = await tx
    .select()
    .from(stockoutPredictions)
    .where(
      and(
        eq(stockoutPredictions.facilityId, proposal.destinationFacilityId),
        eq(stockoutPredictions.medicineId, proposal.medicineId)
      )
    )
    .limit(1);

  await tx.insert(auditLogs).values({
    entityType: "TRANSFER_PROPOSAL",
    entityId: proposal.proposalCode,
    action:
      params.action === "modify"
        ? "MODIFY_AND_APPROVE_TRANSFER"
        : "APPROVE_TRANSFER",
    actorUserId: params.actor.userId,
    actorRole: params.actor.role,
    reason: params.reason,
    previousState,
    newState: {
      status: finalStatus,
      originalProposedQuantity: proposal.proposedQuantity,
      approvedQuantity: targetQuantity,
      batchesTransferred: transferredBatchDetails,
      destinationCoverageAfter: updatedDestStockout?.daysOfCoverage ?? null,
    },
  });

  return {
    proposal: updatedProposal!,
    idempotentReplay: false,
    batchesTransferred: transferredBatchDetails,
    pipelineSummary,
  };
}

export async function processTransferProposalDecision(
  params: TransferDecisionParams
) {
  if (params.actor.role !== "ADMIN") {
    throw new ApprovalWorkflowError(
      403,
      "Forbidden: Only ADMIN role can approve, modify, or reject transfer proposals."
    );
  }

  return withDbTransaction(async (tx) => {
    if (params.idempotencyKey) {
      const [idempotentMatch] = await tx
        .select()
        .from(transferProposals)
        .where(eq(transferProposals.idempotencyKey, params.idempotencyKey))
        .limit(1);

      if (idempotentMatch) {
        return { proposal: idempotentMatch, idempotentReplay: true };
      }
    }

    const lockedRows = await tx.execute(
      sql`SELECT * FROM transfer_proposals WHERE id = ${params.proposalId} FOR UPDATE`
    );
    if (lockedRows.rows.length === 0) {
      throw new ApprovalWorkflowError(404, "Transfer proposal not found.");
    }

    const [proposal] = await tx
      .select()
      .from(transferProposals)
      .where(eq(transferProposals.id, params.proposalId))
      .limit(1);

    if (!proposal) {
      throw new ApprovalWorkflowError(404, "Transfer proposal not found.");
    }

    if (proposal.status !== "pending") {
      throw new ApprovalWorkflowError(
        409,
        `Duplicate or invalid transition: proposal ${proposal.proposalCode} is already '${proposal.status}'.`
      );
    }

    const previousState = {
      status: proposal.status,
      proposedQuantity: proposal.proposedQuantity,
      approvedQuantity: proposal.approvedQuantity,
    };

    if (params.action === "reject") {
      return rejectProposalInTx(tx, proposal, previousState, params);
    }

    return executeApproveOrModifyInTx(tx, proposal, previousState, params);
  });
}

export async function generateProcurementDraft(params: {
  recommendationIds: number[];
  reason: string;
  actor: AuthenticatedSessionUser;
}) {
  if (params.actor.role !== "ADMIN") {
    throw new ApprovalWorkflowError(
      403,
      "Forbidden: Only ADMIN role can generate procurement drafts."
    );
  }
  if (params.recommendationIds.length === 0) {
    throw new ApprovalWorkflowError(
      400,
      "Select at least one procurement recommendation."
    );
  }

  return withDbTransaction(async (tx) => {
    const recs = await tx
      .select()
      .from(procurementRecommendations)
      .where(inArray(procurementRecommendations.id, params.recommendationIds));

    if (recs.length === 0) {
      throw new ApprovalWorkflowError(
        404,
        "No matching procurement recommendations found."
      );
    }

    const draftRef = `PO-DRAFT-${Date.now()}`;
    await tx
      .update(procurementRecommendations)
      .set({
        status: "draft_generated",
        draftReference: draftRef,
      })
      .where(inArray(procurementRecommendations.id, params.recommendationIds));

    await tx.insert(auditLogs).values({
      entityType: "PROCUREMENT_DRAFT",
      entityId: draftRef,
      action: "GENERATE_PROCUREMENT_DRAFT",
      actorUserId: params.actor.userId,
      actorRole: params.actor.role,
      reason: params.reason,
      previousState: recs.map((r) => ({
        id: r.id,
        status: r.status,
        qtyAfterTransfer: r.recommendedQuantityAfterTransfer,
      })),
      newState: {
        draftReference: draftRef,
        recommendationIds: params.recommendationIds,
        note: "Simulated purchase draft only — no real supplier order placed.",
      },
    });

    return {
      draftReference: draftRef,
      count: recs.length,
    };
  });
}
