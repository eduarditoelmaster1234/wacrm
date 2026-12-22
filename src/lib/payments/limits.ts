/**
 * Monthly receipt-reader quota for every account.
 *
 * Receipts are always read with the account's own provider API key now,
 * but the monthly ceiling still applies to the reader feature itself.
 */
export const DEFAULT_MONTHLY_RECEIPT_LIMIT = 5000;
