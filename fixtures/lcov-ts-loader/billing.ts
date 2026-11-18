export function neverCalled(amount: number): number {
  const fee = amount * 0.03;
  return amount + fee;
}
export function chargeCard(amount: number): number {
  const total = amount * 2;
  return total;
}

export const refund = (amount: number): number => {
  return -amount;
};
export class Ledger {
  record(amount: number): number {
    return amount;
  }
  unused(amount: number): number {
    return amount * 4;
  }
}
