"""Usage: python upgrade_paywise.py index.html  ->  writes index.upgraded.html"""
import re, sys, pathlib

src = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else "index.html")
html = src.read_text(encoding="utf-8")
if "exportAccounts" in html:
    sys.exit("This file is already upgraded.")
missing = []

def sub(old, new, every=False):
    global html
    pat = r"\s+".join(map(re.escape, old.split()))
    html, n = re.subn(pat, lambda m: new, html, count=0 if every else 1)
    if not n:
        missing.append(old)

# Dates: use the local day, not UTC (evenings in the US showed tomorrow)
sub("new Date().toISOString().slice(0, 10)", "localDate()", True)
sub("new Date().toISOString().slice(0, 7)", "localDate().slice(0, 7)", True)
for v in ("today", "d", "cur"):
    sub(f"return {v}.toISOString().slice(0, 10);", f"return localDate({v});", True)
sub("function uid(prefix = 'id') {", """function localDate(d = new Date()) {
      const p = (n) => String(n).padStart(2, '0');
      return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
    }

    function uid(prefix = 'id') {""")

# Take-home must subtract 401(k), health premiums and other pre-tax deductions
sub("const netAnnual = Math.max(0, grossAnnual - totalTaxAnnual);",
    "const netAnnual = Math.max(0, grossAnnual - totalTaxAnnual - preTaxAnnual);")
# Debt: roll a paid-off debt's minimum into the next one
sub("if (d.balance <= 0) continue; const interest",
    "if (d.balance <= 0) { pool += d.minPayment; continue; }\n          const interest")

# Storage reports failures; remember the last account
sub("try { window.localStorage.setItem(k, v); } catch {}",
    "try { window.localStorage.setItem(k, v); return true; } catch { return false; }")
sub("useState('demo_ca')", "useState(() => safeStorage.getItem('paywise_last_account') || 'demo_ca')")
save = "safeStorage.setItem(`paywise_state_${activeAccount}`, JSON.stringify(state));"
sub(save, save + "\n        safeStorage.setItem('paywise_last_account', activeAccount);")

# Ask before destructive actions
for fn, msg in [("onResetAccount", "Reset this account to sample data?"),
                ("onClearAllTx", "Delete all transactions?"),
                ("onClearAllGoals", "Delete all savings goals?"),
                ("onClearAllDebts", "Delete all debts?")]:
    sub("onClick={%s}" % fn, "onClick={() => window.confirm('%s') && %s()}" % (msg, fn))

# Account transfer
sub("const handleUpdateIncome =", r"""const exportAccounts = (everything) => {
        const accounts = allAccounts
          .filter((a) => everything || a.id === activeAccount)
          .map((a) => {
            let saved = null;
            try { saved = a.id === activeAccount ? state : JSON.parse(safeStorage.getItem(`paywise_state_${a.id}`)); } catch {}
            return saved && { label: a.label, email: a.email, state: saved };
          })
          .filter(Boolean);
        triggerDownload(`paywise-accounts-${localDate()}.json`, JSON.stringify({ schema: 'paywise_accounts_v1', accounts }, null, 2), 'application/json');
        notify(`Exported ${accounts.length} account(s).`);
      };

      // Always adds new accounts, so existing data is never overwritten.
      const importAccounts = async (file) => {
        try {
          if (file.size > 4 * MAX_PROFILE_UPLOAD_BYTES) throw new Error('File is larger than 20 MB.');
          const data = JSON.parse(await file.text());
          const items = data.schema === 'paywise_accounts_v1' ? data.accounts
            : data.state ? [{ label: data.account, state: data.state }]
            : [{ label: data.profile?.fullName, state: data }];
          const ready = items.map((item) => {
            const res = validateProfileBundleObject(item.state);
            if (res.error) throw new Error(res.error);
            const clean = res.bundle;
            ['scenarios', 'categories', 'transactions', 'recurring', 'savingsGoals', 'debts'].forEach((k) => {
              clean[k] = clean[k].filter((x) => x && typeof x === 'object');
            });
            const id = uid('local');
            return { account: { id, label: `${item.label || 'Account'} (imported)`, email: item.email || 'local@paywise.test' }, state: clean };
          });
          if (!ready.length) throw new Error('No accounts in this file.');
          ready.forEach((r) => {
            if (!safeStorage.setItem(`paywise_state_${r.account.id}`, JSON.stringify(r.state))) throw new Error('Browser storage is full or blocked.');
          });
          const next = [...customAccounts, ...ready.map((r) => r.account)];
          if (!safeStorage.setItem('paywise_custom_accounts', JSON.stringify(next))) throw new Error('Browser storage is full or blocked.');
          setCustomAccounts(next);
          setActiveAccount(ready[0].account.id);
          notify(`Imported ${ready.length} account(s).`);
        } catch (err) {
          notify(`Import failed: ${err.message}`);
        }
      };

      const handleUpdateIncome =""")

sub("onOpenSupabaseModal={() => setShowSupabaseModal(true)}",
    "onOpenSupabaseModal={() => setShowSupabaseModal(true)}\n                  onExportAccounts={exportAccounts}\n                  onImportAccounts={importAccounts}")
sub("onResetAccount, onOpenSupabaseModal }) {",
    "onResetAccount, onOpenSupabaseModal, onExportAccounts, onImportAccounts }) {")
card = '<div className="card p-5 space-y-3"> <h2 className="text-sm font-semibold">Import Profile Bundle</h2>'
sub(card, """<div className="card p-5 space-y-3">
            <h2 className="text-sm font-semibold">Move to another device or site</h2>
            <p className="text-xs text-[#5c6660]">The file holds your financial data unencrypted, so keep it private. Importing adds new accounts and leaves existing ones unchanged.</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => onExportAccounts(false)} className="btn-sage px-4 py-2 rounded-xl text-xs font-medium">Export this account</button>
              <button type="button" onClick={() => onExportAccounts(true)} className="px-4 py-2 rounded-xl border border-[#e4e8e5] text-xs font-medium">Export all accounts</button>
              <label className="px-4 py-2 rounded-xl border border-[#e4e8e5] text-xs font-medium cursor-pointer">
                Import accounts
                <input type="file" accept=".json,application/json" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onImportAccounts(f); }} />
              </label>
            </div>
          </div>

          """ + card)

if missing:
    sys.exit("Nothing written. These snippets were not found:\n- " + "\n- ".join(missing))
out = src.with_name(src.stem + ".upgraded.html")
out.write_text(html, encoding="utf-8")
print("Wrote", out)
