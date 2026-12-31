export const SESSION_VISUAL_STATES = Object.freeze(['ready', 'running', 'waiting', 'error']);

/**
 * Self-contained 4-state session status evaluator.
 * Must NOT reference module-level bindings or template literals so it can be embedded verbatim into the renderer script via `.toString()`.
 */
export function evaluateSessionStatus({
  live = null,
  waitSec = 0,
  unconnSec = 0,
  navigatorOnline = true,
  hasConversation = true,
  slowWaitSec = 60,
  unconnWarnSec = 3,
  unconnErrorSec = 12
} = {}) {
  const isCancelMsg = (msg) => {
    const s = String(msg || '').trim();
    if (!s) return false;
    return /(\bcontext\s+canceled\b|\bcancell?ed\s+by\s+user\b|\baborted\s+by\s+user\b|\buser\s+cancell?ed\b)/i.test(s);
  };

  const hasProvider = Boolean(live && live.hasProvider);
  const aspStatus = hasProvider ? Number(live.aspStatus || 0) : -1;
  const effRunStatus = hasProvider ? Number(live.effRunStatus || 0) : -1;
  const hasTrajectory = Boolean(hasProvider && live.hasTrajectory);
  const execCase = hasProvider ? String(live.execCase || '') : '';
  const hasWaitingSteps = Boolean(live && live.hasWaitingSteps);
  const waitingConfirm = Boolean(live && live.waitingConfirm);
  const loadingText = live ? String(live.loadingText || '').trim() : '';
  const loadingRetryMatch = loadingText
    ? /(?:retrying|Model unavailable|attempt\s*\d+\/\d+|重试|暂不可用|不可用)/i.test(loadingText)
    : false;
  const loadingWaitingMatch = loadingText
    ? /(?:waiting\s+for\s+(?:user|input|confirmation|approval)|等待(?:您的|用户)?(?:输入|确认|批准|授权))/i.test(loadingText)
    : false;
  const stopBtnActive = Boolean(live && live.stopBtnActive);

  const liveDefinitelyStopped = Boolean(
    hasProvider &&
    hasTrajectory &&
    effRunStatus === 1 &&
    !stopBtnActive &&
    !hasWaitingSteps &&
    !waitingConfirm &&
    !loadingWaitingMatch &&
    execCase !== 'modelRequest' &&
    !loadingRetryMatch
  );

  const isExecuting = Boolean(
    !liveDefinitelyStopped && (
      hasProvider
        ? (effRunStatus === 2 || effRunStatus === 3 || execCase === 'modelRequest' || loadingRetryMatch || stopBtnActive)
        : (loadingRetryMatch || stopBtnActive)
    )
  );

  const isWaitingConfirm = Boolean(
    hasWaitingSteps ||
    waitingConfirm ||
    loadingWaitingMatch ||
    (hasProvider && (aspStatus === 4 || /(?:waiting|permission|confirm|approval|userInput)/i.test(execCase)))
  );
  const rawErr = hasProvider && live.lastStepErrorMsg ? String(live.lastStepErrorMsg).trim() : '';
  const isNonCancelErr = Boolean(rawErr && !isCancelMsg(rawErr));
  const isRetrying = Boolean(
    isExecuting && !liveDefinitelyStopped && (
      loadingRetryMatch ||
      (hasProvider && (execCase === 'retry' || execCase === 'backoff' || (execCase === 'modelRequest' && isNonCancelErr)))
    )
  );

  const isStreamUnconnected = Boolean(hasConversation && hasProvider && aspStatus === 0 && !hasTrajectory);
  const unconnDur = Math.max(0, Math.floor(Number(unconnSec) || 0));
  const waitDur = Math.max(0, Math.floor(Number(waitSec) || 0));

  if (!navigatorOnline) {
    return { state: 'error', reason: 'offline' };
  }
  if (isStreamUnconnected && unconnDur >= unconnErrorSec) {
    return { state: 'error', reason: 'disconnect_timeout' };
  }
  if (!isExecuting && !isWaitingConfirm && isNonCancelErr) {
    return { state: 'error', reason: 'step_error' };
  }
  if (isWaitingConfirm) {
    return { state: 'waiting', reason: 'waiting_confirm' };
  }
  if (isStreamUnconnected && unconnDur >= unconnWarnSec) {
    return { state: 'waiting', reason: 'connecting_slow' };
  }
  if (isRetrying) {
    return { state: 'waiting', reason: 'retrying' };
  }
  if (isExecuting && waitDur >= slowWaitSec) {
    return { state: 'waiting', reason: 'slow_wait' };
  }
  if (isExecuting) {
    return { state: 'running', reason: 'executing' };
  }
  return { state: 'ready', reason: 'idle' };
}
