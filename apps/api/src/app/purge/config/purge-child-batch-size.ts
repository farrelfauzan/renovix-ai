/**
 * RNX-127: how many child rows (messages of a conversation, chunks of a knowledge base, runs of an agent, messages of a
 * channel) one statement deletes before the parent row, so a large set is not removed by one giant cascade.
 */
export const PURGE_CHILD_BATCH_SIZE = 1000;
