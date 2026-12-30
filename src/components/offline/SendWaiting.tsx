"use client";

import { useEffect } from "react";
import { useOffline } from "@/src/lib/offline/connection";
import { sendWaiting } from "@/src/lib/offline/outbox";

/** Sends what is waiting whenever there may be a connection: on opening, coming back, or getting signal. Draws nothing. */
export function SendWaiting() {
  const offline = useOffline();
  useEffect(() => {
    if (!offline) void sendWaiting();
  }, [offline]);
  useEffect(() => {
    const send = () => {
      if (!document.hidden) void sendWaiting();
    };
    send(); // even when offline: it also reads what is waiting, to show it
    window.addEventListener("online", send);
    document.addEventListener("visibilitychange", send);
    return () => {
      window.removeEventListener("online", send);
      document.removeEventListener("visibilitychange", send);
    };
  }, []);
  return null;
}
