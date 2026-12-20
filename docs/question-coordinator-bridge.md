# Question coordinator bridge

OMX structured questions are an OMX-owned blocking workflow surface. Coordinator
bridges such as Hermes may render those questions in an operator UI, then submit
a bounded structured answer by `question_id`.

## Event flow

1. A workflow creates a question record under `.omx/state/.../questions/`.
2. OMX appends a `question-created` JSONL event to
   `.omx/state/question-events.jsonl`.
3. A coordinator reads the event or uses the Hermes MCP question tools to render
   the prompt, options, source, session/run correlation, and timeout/state
   metadata.
4. The operator answers in the coordinator UI.
5. The coordinator calls the bounded answer submission tool with:
   - `question_id`
   - `session_id` when the question is session-scoped
   - one structured `answer` or an `answers[]` batch
   - explicit mutation opt-in
6. OMX validates that the id exists and is still `pending` or `prompting`,
   persists the answer, emits `question-answered`, and the waiting workflow
   resumes from the persisted record and the structured `answers[]` response.
   The renderer is closed after acceptance; answer text is not typed into a
   return pane.

Terminal state or runtime failures emit `question-error` with a clear code and
message.

## Leader acknowledgement

After a successful structured answer (`answers[]`), the main leader must give the
user a short, proportional receipt before continuing or handing off: confirm the
received option(s) or a faithful free-text summary, state its interpretation,
name the project/workflow decision made or explicitly say no decision was made
when the answer is descriptive or insufficient, say what changes in the
plan/scope/next step, and surface any unresolved ambiguity or conflict. Keep
`answers[]` as the source of truth. Missing, cancelled, aborted, errored, or
malformed results are not successful answers and must not be acknowledged as
such; follow the existing recovery/re-prompt path instead.

## Safety contract

- Unknown ids fail with `question_unknown`.
- Already answered, aborted, or errored records fail with `question_not_open`.
- Malformed answer payloads fail with `question_invalid_answer`.
- Coordinators receive structured prompt and option schema, not terminal
  scrollback.
- Coordinators submit structured answers to the question record, not arbitrary
  terminal stdin.
- A tmux pane ID identifies a terminal location, not the focused conversation.
  Main and Side composers can share that pane while writing to different
  transcripts, so persisted `return_target` / `return_transport` metadata does
  not authorize conversation-targeted answer delivery. OMX does not send answer
  text or submit Enter to that shared composer.

## Non-goal

This bridge is not a remote terminal editor, shell relay, arbitrary stdin proxy,
or tmux scraping surface. It exists only for structured operator Q&A correlation;
the persisted answer record and structured `answers[]` result are the supported
resume path, preserving OMX context isolation without ambiguous composer input.
