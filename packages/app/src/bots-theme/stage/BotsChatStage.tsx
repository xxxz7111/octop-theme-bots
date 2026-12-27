import { memo } from "react";
import ChatPage from "../../pages/Chat";
import GlobalErrorBoundary from "../../components/ErrorBoundary";

export interface BotsChatStageProps {
  agentId?: string;
  threadId?: string;
}

/**
 * Center column (Col 2) conversation stage.
 * Wraps ChatPage with explicit route param overrides so keeping the 4-column
 * Bots workspace mounted underneath SettingsConsoleModal never drops or resets
 * the active Bot, thread, messages, or streaming WebSocket state.
 *
 * The stage carries its own compact error boundary: it is always mounted, so
 * without one any unhandled error in the chat tree (composer, model catalog,
 * tool cards…) bubbles to the root boundary in App.tsx and takes the whole
 * workspace down — settings/console included. Isolating it here keeps the
 * rest of the shell usable and lets the user switch Bot or reopen settings.
 */
const BotsChatStage = memo(function BotsChatStage({
  agentId,
  threadId,
}: BotsChatStageProps) {
  return (
    <main
      data-slot="bots-chat-stage"
      className="relative flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background"
    >
      <GlobalErrorBoundary
        compact
        resetKey={`${agentId ?? ""}/${threadId ?? ""}`}
      >
        <ChatPage routeParamsOverride={{ agentId, threadId }} />
      </GlobalErrorBoundary>
    </main>
  );
});

export default BotsChatStage;
