/**
 * 費用分帳與結算（純函式，以「分」為整數單位計算，避免浮點誤差）。
 *
 * - computeBalances：算每人「總支出 paid / 總應攤 share / 淨額 net = paid − share」
 * - minimizeTransfers：把多角債務化簡成最少筆轉帳（貪婪配對最大債務人 ↔ 最大債權人）
 */

export type ExpenseInput = {
  amount: number; // 原始金額（元）
  paidBy: string | null; // 付款人 id
  splitMembers: string[]; // 分攤者 id 陣列；空陣列＝全體均分
};

export type Balance = {
  memberId: string;
  paid: number; // 元
  share: number; // 元
  net: number; // 元，正＝別人要還他，負＝他要付出去
};

export type Transfer = {
  from: string; // 付款方
  to: string; // 收款方
  amount: number; // 元
};

const toCents = (v: number) => Math.round(v * 100);
const toYuan = (c: number) => Math.round(c) / 100;

export function computeBalances(
  expenses: ExpenseInput[],
  memberIds: string[],
): Balance[] {
  const paid = new Map<string, number>();
  const share = new Map<string, number>();
  for (const id of memberIds) {
    paid.set(id, 0);
    share.set(id, 0);
  }

  for (const exp of expenses) {
    const cents = toCents(exp.amount);
    if (cents <= 0) continue;

    if (exp.paidBy && paid.has(exp.paidBy)) {
      paid.set(exp.paidBy, paid.get(exp.paidBy)! + cents);
    }

    const parties = (
      exp.splitMembers.length > 0 ? exp.splitMembers : memberIds
    ).filter((id) => share.has(id));
    if (parties.length === 0) continue;

    const base = Math.floor(cents / parties.length);
    let remainder = cents - base * parties.length;
    // 餘數（分）依 id 排序穩定地分給前幾位，確保總額湊得平
    const ordered = [...parties].sort();
    for (const id of ordered) {
      const extra = remainder > 0 ? 1 : 0;
      share.set(id, share.get(id)! + base + extra);
      if (remainder > 0) remainder -= 1;
    }
  }

  return memberIds.map((id) => {
    const p = paid.get(id) ?? 0;
    const s = share.get(id) ?? 0;
    return { memberId: id, paid: toYuan(p), share: toYuan(s), net: toYuan(p - s) };
  });
}

export function minimizeTransfers(balances: Balance[]): Transfer[] {
  const debtors: { id: string; amt: number }[] = []; // amt > 0，代表要付出的分
  const creditors: { id: string; amt: number }[] = [];
  for (const b of balances) {
    const cents = toCents(b.net);
    if (cents < 0) debtors.push({ id: b.memberId, amt: -cents });
    else if (cents > 0) creditors.push({ id: b.memberId, amt: cents });
  }

  // 金額大的先處理，讓轉帳筆數盡量少
  debtors.sort((a, b) => b.amt - a.amt);
  creditors.sort((a, b) => b.amt - a.amt);

  const transfers: Transfer[] = [];
  let i = 0;
  let j = 0;
  while (i < debtors.length && j < creditors.length) {
    const pay = Math.min(debtors[i].amt, creditors[j].amt);
    if (pay > 0) {
      transfers.push({
        from: debtors[i].id,
        to: creditors[j].id,
        amount: toYuan(pay),
      });
    }
    debtors[i].amt -= pay;
    creditors[j].amt -= pay;
    if (debtors[i].amt === 0) i += 1;
    if (creditors[j].amt === 0) j += 1;
  }

  return transfers;
}

export function settle(expenses: ExpenseInput[], memberIds: string[]) {
  const balances = computeBalances(expenses, memberIds);
  const transfers = minimizeTransfers(balances);
  return { balances, transfers };
}
