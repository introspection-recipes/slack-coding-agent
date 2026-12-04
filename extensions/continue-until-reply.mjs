// Keeps a request going until its outcome is delivered to Slack. A request is
// finished when a `channels reply` with final:true succeeds; a turn that ends
// without one is continued, up to a ceiling. This replaces both the old Ralph
// checkpoint tool and the channel's own required-reply guard, which the
// package turns off (`requireReply: false`) so that only one handler reacts
// when a turn ends.

const DEFAULT_MAX_CONTINUATIONS = 12;

function maxContinuations() {
  const configured = Number.parseInt(
    process.env.MAX_CONTINUATIONS ?? process.env.RALPH_MAX_CONTINUATIONS ?? "",
    10,
  );
  return Number.isInteger(configured) && configured > 0 ? configured : DEFAULT_MAX_CONTINUATIONS;
}

function isFinalReply(toolName, args) {
  return toolName === "channels" && args?.command === "reply" && args?.final !== false;
}

export default function registerContinueUntilReply(pi) {
  const ceiling = maxContinuations();
  const pendingReplies = new Set();
  let delivered = false;
  let continuations = 0;
  let wrapUpSent = false;
  let stopped = false;

  pi.on("message_start", (event) => {
    // A new request from the person starts over. Continuations are custom
    // messages, so they never reset this.
    if (event.message.role !== "user") return;
    delivered = false;
    continuations = 0;
    wrapUpSent = false;
    stopped = false;
  });

  pi.on("tool_execution_start", (event) => {
    if (isFinalReply(event.toolName, event.args)) pendingReplies.add(event.toolCallId);
  });

  pi.on("tool_execution_end", (event) => {
    if (!pendingReplies.delete(event.toolCallId)) return;
    if (!event.isError) delivered = true;
  });

  pi.on("agent_end", (event, ctx) => {
    const last = [...event.messages].reverse().find((message) => message.role === "assistant");
    if (
      delivered ||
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
          customType: "continue-until-reply-failed",
          content:
            "Stopped: the continuation limit was reached and no final reply reached Slack. Nothing was posted automatically.",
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
          customType: "continue-until-reply",
          content:
            "[CONTINUATION LIMIT] Take no new implementation actions. Deliver the current result, or the blocker and its evidence, to the Slack thread now with channels command reply, final:true. If an earlier reply's outcome is uncertain, read the thread before replying so nothing is posted twice.",
          display: false,
        },
        { triggerTurn: true, deliverAs: "followUp" },
      );
      return;
    }

    continuations += 1;
    pi.sendMessage(
      {
        customType: "continue-until-reply",
        content: `[CONTINUATION ${continuations}/${ceiling}] No final reply has reached Slack, so the request is still open. Keep working toward its outcome rather than summarizing. When it is reached (the pull request is open, the question answered, one decision needed from the requester, or a blocker with evidence), deliver it with channels command reply, final:true. Use final:false only for progress.`,
        display: false,
      },
      { triggerTurn: true, deliverAs: "followUp" },
    );
  });
}
