"use client";

import { useEffect, useState, useRef } from "react";
import { Clock, AlertTriangle } from "lucide-react";

interface AssessmentTimerProps {
  deadlineAt?: string | null;
  serverNow?: string | null;
  onExpire: () => void;
}

export function AssessmentTimer({
  deadlineAt,
  serverNow,
  onExpire,
}: AssessmentTimerProps) {
  const [remainingSeconds, setRemainingSeconds] = useState<number | null>(null);
  const expiredTriggeredRef = useRef(false);

  useEffect(() => {
    if (!deadlineAt) return;

    // Server-clock offset calculation (Amendment 2):
    // Computes client-to-server time offset so a wrong local machine clock cannot distort time
    const initialServerMs = serverNow ? new Date(serverNow).getTime() : Date.now();
    const clientNowMs = Date.now();
    const serverClockOffset = initialServerMs - clientNowMs;

    const deadlineMs = new Date(deadlineAt).getTime();

    const updateRemaining = () => {
      const estimatedServerNow = Date.now() + serverClockOffset;
      const diffMs = deadlineMs - estimatedServerNow;
      const diffSec = Math.max(0, Math.floor(diffMs / 1000));
      setRemainingSeconds(diffSec);

      if (diffSec <= 0 && !expiredTriggeredRef.current) {
        expiredTriggeredRef.current = true;
        onExpire();
      }
    };

    updateRemaining();
    const interval = setInterval(updateRemaining, 1000);
    return () => clearInterval(interval);
  }, [deadlineAt, serverNow, onExpire]);

  if (!deadlineAt || remainingSeconds === null) {
    return null;
  }

  const hours = Math.floor(remainingSeconds / 3600);
  const minutes = Math.floor((remainingSeconds % 3600) / 60);
  const seconds = remainingSeconds % 60;

  const formattedTime =
    hours > 0
      ? `${hours}:${minutes.toString().padStart(2, "0")}:${seconds.toString().padStart(2, "0")}`
      : `${minutes.toString().padStart(2, "0")}:${seconds.toString().padStart(2, "0")}`;

  const isLowTime = remainingSeconds > 0 && remainingSeconds <= 300; // < 5 minutes
  const isCritical = remainingSeconds > 0 && remainingSeconds <= 60; // < 1 minute

  return (
    <div className="flex items-center gap-2">
      <div
        className={`flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-mono font-semibold transition-colors ${
          isCritical
            ? "bg-red-50 text-red-700 border border-red-300 animate-pulse"
            : isLowTime
            ? "bg-amber-50 text-amber-800 border border-amber-300"
            : "bg-blue-50 text-blue-700 border border-blue-200"
        }`}
        title="Time Remaining (Server Enforced)"
      >
        <Clock className={`h-3.5 w-3.5 ${isLowTime ? "text-amber-600" : "text-blue-600"}`} />
        <span>{formattedTime}</span>
      </div>

      {isLowTime && (
        <span className="hidden sm:inline-flex items-center gap-1 text-[11px] font-medium text-amber-700 bg-amber-50 px-2 py-0.5 rounded border border-amber-200">
          <AlertTriangle className="h-3 w-3 text-amber-600" />
          Time running low
        </span>
      )}
    </div>
  );
}
