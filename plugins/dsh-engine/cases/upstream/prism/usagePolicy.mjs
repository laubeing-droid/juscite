export class UsagePolicyError extends Error {
  constructor(message) {
    super(message);
    this.name = "UsagePolicyError";
  }
}

export class ReviewUsageBudget {
  usedCalls = 0;
  usedOutputTokens = 0;

  constructor(plan) { this.plan = plan; }

  reserve(outputTokens) {
    const nextCalls = this.usedCalls + 1;
    const nextTokens = this.usedOutputTokens + outputTokens;
    if (nextCalls > this.plan.modelCalls || nextTokens > this.plan.outputTokens) {
      throw new UsagePolicyError("Compliance review AI budget exhausted");
    }
    this.usedCalls = nextCalls;
    this.usedOutputTokens = nextTokens;
  }

  snapshot() {
    return {
      usedCalls: this.usedCalls,
      usedOutputTokens: this.usedOutputTokens,
    };
  }
}

export class UsagePolicyService {
  constructor(
    limits = {
      concurrency: 3,
      modelCalls: 64,
      outputTokens: 70_000,
    },
  ) { this.limits = limits; }

  createComplianceReviewBudget(ruleCount, questionCount) {
    const requestedCalls = ruleCount + questionCount + 3;
    const requestedTokens = (ruleCount + questionCount) * 1_024 + 4_024;
    if (requestedCalls > this.limits.modelCalls || requestedTokens > this.limits.outputTokens) {
      throw new UsagePolicyError("Compliance review exceeds the per-review AI budget");
    }
    return new ReviewUsageBudget({
      concurrency: this.limits.concurrency,
      modelCalls: requestedCalls,
      outputTokens: requestedTokens,
    });
  }

  createTabularReviewBudget(documentCount, columnCount) {
    const requestedCalls = documentCount;
    const requestedTokens = documentCount * Math.min(Math.max(columnCount, 1) * 1_024, 8_192);
    if (requestedCalls > this.limits.modelCalls || requestedTokens > this.limits.outputTokens) {
      throw new UsagePolicyError("Tabular review exceeds the per-review AI budget");
    }
    return new ReviewUsageBudget({
      concurrency: this.limits.concurrency,
      modelCalls: requestedCalls,
      outputTokens: requestedTokens,
    });
  }

  tabularPlan(documentCount, targetCellCount) {
    const requestedCalls = documentCount;
    const requestedTokens =
      documentCount === 0
        ? 0
        : Math.min(Math.max(Math.ceil(targetCellCount / documentCount), 1) * 1_024, 8_192) *
          documentCount;
    if (requestedCalls > this.limits.modelCalls || requestedTokens > this.limits.outputTokens) {
      throw new UsagePolicyError("Tabular review exceeds the per-review AI budget");
    }
    return {
      concurrency: this.limits.concurrency,
      modelCalls: this.limits.modelCalls,
      outputTokens: this.limits.outputTokens,
    };
  }

  assertTabularRequest(documentCount, targetCellCount) {
    this.tabularPlan(documentCount, targetCellCount);
  }
}

export async function mapWithConcurrency(
  values,
  concurrency,
  mapper,
) {
  if (!Number.isInteger(concurrency) || concurrency <= 0) {
    throw new Error("Concurrency must be a positive integer");
  }
  const output = new Array(values.length);
  const entries = values.entries();
  const worker = async () => {
    for (const [index, value] of entries) {
      output[index] = await mapper(value, index);
    }
  };
  const workerCount = Math.min(concurrency, values.length);
  await Promise.all(Array.from({ length: workerCount }, worker));
  return output;
}

// Persist counters per review. Missing usage keeps the reservation.
export function createUsagePolicy(config = {}, snapshot = {}) {
  const plan = {
    concurrency: config.concurrency ?? 3,
    modelCalls: config.maxRequests ?? 64,
    outputTokens: config.maxOutputTokens ?? 70000,
  };
  if (!Object.values(plan).every(n => Number.isSafeInteger(n) && n >= 0) || !plan.concurrency)
    throw new UsagePolicyError("Invalid review budget");
  const budget = new ReviewUsageBudget(plan);
  budget.usedCalls = snapshot.usedCalls ?? 0;
  budget.usedOutputTokens = snapshot.usedOutputTokens ?? 0;
  return {
    plan,
    reserve(estimate) {
      budget.reserve(estimate);
      return {estimate, call: budget.usedCalls};
    },
    settle(reservation, usage) {
      const tokens = usage?.outputTokens ?? usage?.output_tokens;
      if (Number.isSafeInteger(tokens) && tokens >= 0)
        budget.usedOutputTokens += tokens - reservation.estimate;
    },
    snapshot: () => budget.snapshot(),
  };
}
