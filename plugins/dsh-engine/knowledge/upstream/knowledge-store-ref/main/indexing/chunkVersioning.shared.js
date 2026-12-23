export function buildChunkVersionTransitionPlan(input) {
    const previousIndexVersion = input.previousIndexVersion ?? null;
    if (!input.succeeded) {
        return {
            nextCurrentIndexVersion: previousIndexVersion,
            stagedVersionToDiscard: input.stagedIndexVersion,
            previousVersionToDelete: null
        };
    }
    return {
        nextCurrentIndexVersion: input.stagedIndexVersion,
        stagedVersionToDiscard: null,
        previousVersionToDelete: previousIndexVersion && previousIndexVersion !== input.stagedIndexVersion
            ? previousIndexVersion
            : null
    };
}
