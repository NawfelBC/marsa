# Follow-ups found during the UI audit (not fixed in the polish pass)

## 1. Results and Reports disagree for the same week

On the canonical demo seed (anchor Tue 27 Oct 2026), signed in as Faisal, on 2026-11-03:

| Figure                        | `/app/results` (tab "Week 43 · 19–25 Oct") | `/app/reports/2026-W43` ("Week 43 · 19 to 25 October")                            |
| ----------------------------- | ------------------------------------------ | --------------------------------------------------------------------------------- |
| Tasks handled by the crew     | **4,603**                                  | **3,412** ("3,412 tasks" in the list, "tasks handled by the crew" in the summary) |
| Errors caught before payment  | **AED 12,130**                             | **AED 6,910** ("AED 6,910 in errors caught before payment")                       |
| Median first reply to a quote | **13 min**                                 | **14 min** ("Quote replies went out in a median of 14 min this week")             |

- **Results:** "Busiest day Thursday · 640". The "Biggest catches" list has AED 4,553.90 (INV-77318),
  AED 3,416.10 (DCC-260796A) and AED 2,150 (INV-20931).
- **Possible causes:**
  - the report is a stored snapshot (written Monday 06:00) while Results computes live;
  - the week bounds differ (time zone or inclusive end);
  - the two pages count different task kinds.
- **Why it matters:** an owner who opens both will distrust both. Either align the definitions or label
  them ("as written on Monday" vs "live").
- **Audit note:** an earlier screenshot showed "AED 12,064.37" on Results. That was the count-up animation
  caught mid-frame, not a real value.

## 2. "Supervised by Nawfel" on the Crew page

`/app/crew` header (desktop): "Supervised by Nawfel · quality review on Thursdays". The setup page also has a
"Message Nawfel" action. The operator's first name is shown to every customer user. Check whether that is
the intended product copy for real tenants, or seed data that should come from the tenant's operator
settings. The data was left untouched.

## 3. A flaky phone test: `instant-tabs.spec.ts` "after a decision, the tabs fetched before it never show the old queue"

Under parallel load the tap on "Back to approvals" sometimes times out: Playwright reports that `<html>`
intercepts the tap while the page changes under it. On unchanged `main` (`--project=mobile
--repeat-each=6`) it failed 4 of 60 runs; on `ui-polish` 5 of 66. It passes on its own every time. The
test needs to wait for the decision's navigation to settle before tapping, or the tap target needs to stay
mounted. Not changed in the polish pass.
