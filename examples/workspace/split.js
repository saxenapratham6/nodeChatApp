// Split a bill between people, in cents.
export function splitBill(totalCents, people) {
  const share = Math.floor(totalCents / people);
  return Array.from({ length: people }, () => share);
}
