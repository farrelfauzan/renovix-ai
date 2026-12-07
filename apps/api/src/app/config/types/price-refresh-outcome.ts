/** What the price refresh did for one model (RNX-431): whether it recorded the model's pending diff and wrote an alert. */
export interface PriceRefreshOutcome {
  readonly isRecorded: boolean;
  readonly isAlerted: boolean;
}
