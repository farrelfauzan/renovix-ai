/** RNX-395: a channel's id, owner and stored icon, as the purge reads them before it deletes the icon file. */
export interface ChannelIconOwner {
  readonly id: string;
  readonly userId: string;
  readonly icon: string | null;
}
