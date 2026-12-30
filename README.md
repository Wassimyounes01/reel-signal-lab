![Reel Signal Lab](assets/cover.svg)

# Reel Signal Lab

**Which Reel is worth studying?** Compare each clip with the creator’s other posts, check past predictions against later observations and time the next script.

**[Download ZIP](../../releases/download/v1.0.0/reel-signal-lab-1.0.0.zip)** &nbsp; · &nbsp; [SHA-256](../../releases/download/v1.0.0/SHA256SUMS.txt) &nbsp; · &nbsp; [Release notes](../../releases/tag/v1.0.0)

**Offline** · **No packages** · **No account required** · **JSON in and out**

## Which clip deserves a follow-up?

A creator sees 7,600 plays on a pinned Reel and 3,600 on an ordinary post. A pin can change who sees a post, so the sample excludes that clip. In the sample, the ordinary post earned **3.6 times** the typical views of its peers. That makes its opening worth testing again.

- **Plan a sequel** — Compare similar posts from one account. Pick one element to repeat and see whether the result holds on a new clip.
- **Trim a voiceover** — The sample script takes about 45 to 49 seconds with pauses. For a 30-second slot, shorten the draft before you record.

> [!TIP]
> Run `node signals.cjs outliers examples/snapshot.json` and compare clips 6 and 7 in [the sample data](examples/snapshot.json).

The numbers identify an unusual result. You still need an experiment to learn why it happened.

## See whether a product demo leaves time for a close-up

Asking a chat assistant for a one-minute script can produce a draft that barely fits when read straight through. A demonstration also needs pauses for the viewer to see the result.

**Worked example** — Enter a 150-word spoken script and allow four seconds for a close-up. At 150 to 165 words per minute, the estimated read spans **58.5 to 64 seconds**. The slow end misses the one-minute target. Trim to 135 words with the same pause and the estimate falls to **53.1 to 58 seconds**.

**What you gain** — Compare both timing estimates and record a timed read before filming. You can protect the close-up by cutting words elsewhere.

**When to keep it simple** — Use a stopwatch directly if you already have a recording. Speaker pace can differ from the estimate.

[Compare related tools](../../../genesis-suite/blob/codex/initial-release/TOOLS.md) · [Test against your current workflow](../../../genesis-suite/blob/codex/initial-release/WORKFLOWS.md)

## Try the paper craft example

Download the project, open a terminal in its folder and run the three commands with Node.js 22 or newer. All the sample data is fictional.

```sh
node signals.cjs outliers examples/snapshot.json
node signals.cjs forecast examples/forecast.json
node check.cjs examples/draft.json
```

| Question | What the example shows |
| --- | --- |
| Which clip stands out? | Clip 6 has **3,600 views**, or **3.6×** its peer median. Clip 7 has 7,600 views but is pinned, so the report excludes it. |
| Which predictions held up? | Bookmark saves rose, envelope saves rose despite a predicted drop, and notebook saves are still pending. **One hit, one miss, one hold.** |
| Will the next script fit? | The script has **116 words**. Including three seconds of pauses, the estimated read is **45.2–49.4 seconds**. |

## Compare clips fairly

Copy [snapshot.json](examples/snapshot.json) and replace the observations. The tool compares each Reel with the other eligible Reels **from that same creator**. It removes the candidate before computing the median. One strong result can suggest a follow-up experiment. The numbers alone cannot identify what caused the result.

| Input | How to fill it in |
| --- | --- |
| `asOf` | Use a date and time with a timezone. Keep this snapshot at or before the current clock. |
| `age` | Choose inclusive completed days with `minDays` and `maxDays`. Alternatively, set only `checkpointHours` and supply an exact `observedAt` for each row. |
| `creator` and `url` | Enter a handle and a Reel URL. URLs identify duplicate clips. The program never opens them. |
| `publishedAt` and `views` | Supply the publication time and the recorded count. Prefer exact numbers when available. |
| `pinned`, `paid` and `ambiguous` | The default comparison requires all three to be explicitly false. A paid or pinned clip never supplies a baseline. |

If promotion status is unknown, use a common snapshot with `publicUnverified` set to `true`. Set `paid` to `null` and `noPaidDisclosure` to `true` only after checking that no disclosure is visible. Use `pinned` set to `"not-shown"` when necessary. The report labels promotion **unknown**.

By default a clip needs **five peers** and a **3× multiple**. Adjust `minPeers` and `minMultiple` in the top-level document. A missing comparison group produces `insufficient-peers`. A baseline that may be zero produces `zero-baseline`. Check `excluded` for row numbers and reasons. Conflicting copies of the same Reel are all excluded.

**Try changing clip 6** from `3600` to `"3.0K"`. The tool allows for rounding or truncation, so that label could represent 2,950 to 3,099 views. With a median of 1,000 the range crosses the 3× threshold. Its status becomes `uncertain-rounding`. An exact count of `3000` qualifies.

## Keep a prediction ledger

[forecast.json](examples/forecast.json) records predictions before the results arrive. Give each prediction its own ID, topic, metric, baseline, direction and horizon in hours. Preserve the dated original separately. The tool cannot prove when a prediction was made.

- Before the due time, a prediction stays on **hold**, even if an actual result is present.
- When due, supply `actual.value` and `actual.observedAt`. Only a measurement at the exact horizon receives a hit or miss.
- Missing or mistimed results appear as `awaiting-actual` or `off-horizon` and stay outside the score.

## Check a draft

[draft.json](examples/draft.json) shows a simple editorial format. Use one object or an array. Choose `tutorial`, `comparison`, `field-test`, `explainer` or `behind-the-scenes` as the category. Keep the caption and spoken script separate.

- End the caption with a blank line and **three distinct topic hashtags**. Keep labels, links and stage directions out of the script.
- The timing estimate uses 150–165 words per minute and adds `pauseSeconds`. Both estimates must fit 40–60 seconds. Use `spokenRead` to spell out numbers or units.
- For field tests and first-person claims, add a brief `firsthandEvidence` note. For a promised resource, add `deliveryEvidence`. The checker can flag missing notes but cannot validate the claims.

These are **house rules**. The language checks target English and the timing estimate depends on the speaker. Record a timed read before publishing.

## Local use and testing

The commands read direct paths to local UTF-8 JSON files up to 4 MiB. They reject duplicate keys and symbolic links. Reports can contain creator names, Reel URLs and topic text. Review them before sharing.

The comparison command exits with code `1` on invalid input. The draft command returns `1` for flagged drafts and `2` for invalid input. Successful runs exit with `0`.

```sh
node --test
```

The tests cover the example reports, calendar boundaries, duplicate clips, rounding, incorrect observation times, hidden outcomes and script timing.
