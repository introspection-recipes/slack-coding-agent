// Keeps a request going until it is done, by one signal this Recipe defines
// below. A turn that ends without that signal is continued, up to a ceiling;
// at the ceiling the agent is told to wrap up, and if it still is not done it
// stops. Only the lines above DEFAULT_MAX_CONTINUATIONS differ between the
// Recipes that use this file.

// Done: a final `channels reply` succeeded. The channel's own required-reply
// guard is off (`requireReply: false`) so only this handler reacts when a turn
// ends.
function isDoneCall(toolName, args) {
  return toolName === "channels" && args?.command === "reply" && args?.final !== false;
}
const DONE = "final reply in the Slack thread";
const FINISH =
  "When the outcome is reached (the pull request is open, the question answered, one decision needed from the requester, or a blocker with evidence), deliver it with channels command reply, final:true. Use final:false only for progress.";
const WRAP_UP =
  "Deliver the current result, or the blocker and its evidence, to the Slack thread now with channels command reply, final:true. If an earlier reply's outcome is uncertain, read the thread before replying so nothing is posted twice.";

const DEFAULT_MAX_CONTINUATIONS = 12;

function maxContinuations() {
  const configured = Number.parseInt(
    process.env.MAX_CONTINUATIONS ?? process.env.RALPH_MAX_CONTINUATIONS ?? "",
    10,
  );
  return Number.isInteger(configured) && configured > 0 ? configured : DEFAULT_MAX_CONTINUATIONS;
}

export default function registerContinueUntil(pi) {
  const ceiling = maxContinuations();
  const pendingDone = new Set();
  let done = false;
  let continuations = 0;
  let wrapUpSent = false;
  let stopped = false;

  pi.on("message_start", (event) => {
    // A new request from the person starts over. Continuations are custom
    // messages, so they never reset this.
    if (event.message.role !== "user") return;
    done = false;
    continuations = 0;
    wrapUpSent = false;
    stopped = false;
  });

  pi.on("tool_execution_start", (event) => {
    if (isDoneCall(event.toolName, event.args)) pendingDone.add(event.toolCallId);
  });

  pi.on("tool_execution_end", (event) => {
    if (!pendingDone.delete(event.toolCallId)) return;
    if (!event.isError) done = true;
  });

  pi.on("agent_end", (event, ctx) => {
    const last = [...event.messages].reverse().find((message) => message.role === "assistant");
    if (
      done ||
      stopped ||
      ctx?.signal?.aborted ||
      !last ||
      last.stopReason === "aborted" ||
      last.stopReason === "error"
    ) {
      return;
    }

    if (wrapUpSent) {
      stopped = true;
      pi.sendMessage(
        {
          customType: "continue-until-failed",
          content: `Stopped: the continuation limit was reached with no ${DONE}. Nothing was posted automatically.`,
          display: true,
          details: { status: "failed", continuations },
        },
        { triggerTurn: false },
      );
      return;
    }

    if (continuations >= ceiling) {
      wrapUpSent = true;
      pi.sendMessage(
        {
          customType: "continue-until",
          content: `[CONTINUATION LIMIT] Take no new implementation actions. ${WRAP_UP}`,
          display: false,
        },
        { triggerTurn: true, deliverAs: "followUp" },
      );
      return;
    }

    continuations += 1;
    pi.sendMessage(
      {
        customType: "continue-until",
        content: `[CONTINUATION ${continuations}/${ceiling}] No ${DONE} yet, so the request is still open. Keep working toward its outcome rather than summarizing. ${FINISH}`,
        display: false,
      },
      { triggerTurn: true, deliverAs: "followUp" },
    );
  });
}
