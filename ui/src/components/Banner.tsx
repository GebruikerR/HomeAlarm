import React from "react";
import { peopleHome } from "../format";
import type { StatePayload } from "../types";

interface BannerProps {
  state: StatePayload;
}

export default function Banner({ state }: BannerProps) {
  if (!state.multi_person) return null;
  
  const count = peopleHome(state);
  if (count === 0) return null;

  return (
    <div className="banner">
      <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
        <circle cx="9" cy="7" r="3.2"/>
        <path d="M3.5 19c0-3 2.5-5 5.5-5s5.5 2 5.5 5z"/>
        <circle cx="17" cy="8" r="2.6"/>
        <path d="M13.8 19c.3-2.4 1.7-4 3.2-4 1.9 0 3.5 1.6 3.5 4z"/>
      </svg>
      <span className="text">
        {count} people home{state.paused ? " — alarms paused" : ""}
      </span>
    </div>
  );
}
