# Candidate 02 Verification Report

- Competition: token-radar-01, isolated workspace E:\makefun-build\token-radar-01-c2\entry
- Official kit: refreshed from /c/token-radar-01/kit; kit bundle ea1c9dccab78e6846655e81b921a79465c7267677ea2e0908624ddbc8a012d43; CLI SHA-256 057e8260050aa81412cfa044434935b03d047627533d87a8a457d50b2fb7f457.
- Dashboard source bytes: 56684; dossier text bytes: 57015; dossier cut marker: False.
- Board: 198 ranked rows; 40/40 watchlist; 20 off-list >= $50M; 138 early gems; 92 live-MCap peers; 152 live ticker-only; 316 excluded; 758/758 reconciled.
- Ranking: strict Conditional Implied MCap (implied_value_usd = conditional_implied_mcap_usd); Implied MCap is separate conditional_implied_mcap_usd * Token-Presence Score.
- Stage A: n=92; LOOCV factor x7.69; walk-forward factor x8.89; Duan 1.9929; bootstrap TVL-slope sign 100%; placebo R2 -0.1537 PASS; Age-Cohort P25-P75 hit 63% and P10-P90 hit 69%.
- Stage B: n=442; 10-fold Brier 0.2118; accuracy 68%; TVL 50/50 Brier 0.2286; accuracy 62%; bootstrap sign 100%; placebo Brier 0.2509 PASS.
- Farm plans: 8 steps per row, explicit per-step gas and minutes; totals reconcile into net $/hr and breakeven.
- Determinism: two runs produced identical board SHA-256 0801cbc4306a32eaec3efd022bcae85f0b36c3f3486e60491a758c6958fc8f1e and identical dossier SHA-256 908bcb13e065f9c6942173eddb474f484c69adb546eb47828e66e9b3d14f7e8d.
- Screenshots: 01-board 1440x1440 / 162130 bytes; 02-detail 1440x1100 / 96798 bytes; 03-filtered 1440x1100 / 137184 bytes.
- Muse handoff copied to C:\Users\Administrator\.orca\bots\muse\muse-ai-bridge\outgoing\token-radar-c2-01.png, -02.png, -03.png.
- Official makefun check: 5 passes, transcript gate only failure because this worker does not own the coordinator session bundle. grade-local is unavailable for program/v1 because scorer/reference data are not published in the kit.
- Stopped before GitHub push and makefun submit.
