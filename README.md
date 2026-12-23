# KPL 10 Global BP Live Broadcast Simulator (`LedgerDraft`)

Interactive Honor of Kings Pro League (**KPL**) 10-Ban BO7 Global BP Simulator — running **100% client-side** on GitHub Pages with strictly zero-leakage pre-2026 trained weights and causal pre-match knowledge bases.

🌐 **Live Demo**: https://kobe24forever263.github.io/kpl-bp-simulator/

## Highlights
- **Official KPL 10 Broadcast HUD + Honor of Kings In-Game Draft UI**: Full-bleed vertical hero splash cards, diagonal-slashed 10-Ban scoreboard, live hover previews, circular gold-rimmed hero selector, and bilingual **中文 / EN** switcher.
- **Zero-Leakage Historical BO7 Replay (70 Out-of-Time 2026 BO7s)**: All models (`LedgerDraft-Lite`, `B4 Myopic-MCTS`, `B2 KB-Ranker`, `B1 MetaFreq`, `DraftValueModelA`, `MatchOutcomeOracleB`) use weights trained strictly before `2026-01-01` paired with causal pre-match KBs (`game_date < series_date`). Ground-truth match outcomes are lazy-loaded only if you click **Reveal Real BP**.
- **Custom / Hypothetical Matchups**: Pick any two KPL teams (Blue/Red swap), choose from 5 causal 2026 patch cutoffs, and draft full BO7 / BO5 / BO1 / Game 7 Peak Blind Pick series with authentic KPL rules (asymmetric Global BP locks, 5-role bipartite feasibility, and single-variant Flowborn / 元流之子 rules).
