/**
 * DOKU Checkout's amount limits for our orders, in rupiah (RNX-401). DOKU documents no Checkout-wide minimum, only
 * per-method ones; Rp10.000 is the highest of the launch methods' (BCA VA, OVO, DANA, ShopeePay), so every method
 * offered accepts the amount. The maximum is one cap for every method (Rp10.000.000, the QRIS cap).
 */
export const DOKU_LIMITS = {
  minAmountRupiah: 10_000,
  maxAmountRupiah: 10_000_000,
} as const;
