# pstack model configuration. One line per role.
# Reemplaza a ~/.claude/rules/pstack-models.md en este repositorio. El porqué: «El gasto» de odentia-entrega.
# Un papel con un solo modelo lanza un solo subagente: aquí no hay paneles.
# defaults: 3
# budget: small (medium)
feature, refactoring: sonnet medium
bug-fix: sonnet medium
perf-issue: sonnet medium
hillclimb: sonnet medium
judgment and prose: sonnet medium
arena runners: sonnet medium
arena cross-judge pool: inherit-parent
swarm workers: sonnet medium
interrogate reviewers: sonnet medium
