import { PURGE_CHILD_BATCH_SIZE } from "../config/purge-child-batch-size";
import { deleteInBatches } from "./delete-in-batches";

describe("RNX-127: deleteInBatches", () => {
  it("stops after the first batch smaller than the batch size and returns the total", async () => {
    const mockDeleteBatch = jest
      .fn()
      .mockResolvedValueOnce(PURGE_CHILD_BATCH_SIZE)
      .mockResolvedValueOnce(PURGE_CHILD_BATCH_SIZE)
      .mockResolvedValueOnce(7);

    const actual = await deleteInBatches(mockDeleteBatch);

    expect(actual).toBe(2 * PURGE_CHILD_BATCH_SIZE + 7);
    expect(mockDeleteBatch).toHaveBeenCalledTimes(3);
    expect(mockDeleteBatch).toHaveBeenCalledWith(PURGE_CHILD_BATCH_SIZE);
  });

  it("calls once when there is nothing to delete", async () => {
    const mockDeleteBatch = jest.fn().mockResolvedValue(0);

    const actual = await deleteInBatches(mockDeleteBatch);

    expect(actual).toBe(0);
    expect(mockDeleteBatch).toHaveBeenCalledTimes(1);
  });
});
