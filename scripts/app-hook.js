useEffect(() => {
  const names = { RENT_AND_UTILITIES: 'Utilities', TRANSPORTATION: 'Transportation', FOOD_AND_DRINK: 'Restaurants',
    MEDICAL: 'Healthcare', GENERAL_MERCHANDISE: 'Shopping', ENTERTAINMENT: 'Entertainment',
    PERSONAL_CARE: 'Personal care', LOAN_PAYMENTS: 'Debt payments' };
  const onBank = (e) => {
    if (activeAccount.startsWith('demo_')) return; // never mix bank data into samples
    setState((prev) => {
      const old = Object.fromEntries(prev.transactions.map((t) => [t.id, t]));
      const bank = e.detail
        // transfers and card payoffs would count the same money twice
        .filter((b) => !/^TRANSFER_/.test(b.category) && b.detail !== 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT')
        .map((b) => {
          const id = `bank_${b.id}`;
          const name = b.detail === 'FOOD_AND_DRINK_GROCERIES' ? 'Groceries' : names[b.category] || 'Miscellaneous';
          const type = b.amount < 0 ? 'income' : 'expense'; // Plaid: positive means money out
          return { id, date: b.date, description: b.name, amount: Math.abs(b.amount), type, isRecurring: false,
            categoryId: type === 'income' ? null : old[id]?.categoryId || prev.categories.find((c) => c.name === name)?.id || null };
        });
      const manual = prev.transactions.filter((t) => !String(t.id).startsWith('bank_'));
      return { ...prev, transactions: [...bank, ...manual].sort((a, b) => b.date.localeCompare(a.date)) };
    });
  };
  window.addEventListener('paywise-bank', onBank);
  window.dispatchEvent(new Event('paywise-bank-ready'));
  return () => window.removeEventListener('paywise-bank', onBank);
}, [activeAccount]);
