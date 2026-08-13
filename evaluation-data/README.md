# evaluation-data

Working directory for the real-interior evaluation. **Nothing real lives here yet.**

`.gitignore` ignores everything except itself, READMEs and `*.example.*` files. Raw
media, real manifests, real labels and real results are deliberately untracked: a
contributor consented to an evaluation team reviewing their bedroom, not to it
entering a git history that cannot be un-published.

| directory | contents | tracked |
| --- | --- | --- |
| `raw-media/` | contributed photos and video | never |
| `manifests/` | consent + ground truth per participant | only `*.example.json` |
| `labels/` | reviewer submissions | only `*.example.jsonl` |
| `results/` | model output and metrics | never |

`scripts/ai-eval/check-no-raw-media.sh` fails the build if a media file ever becomes
tracked under here.
