"use client";

import { CheckCircle2, ScanLine } from "lucide-react";
import { useState } from "react";

export function PartnerCodeDemo() {
  const [code, setCode] = useState("");
  const [validated, setValidated] = useState(false);
  return (
    <div className="partner-code-card">
      <div className="partner-code-icon">{validated ? <CheckCircle2 size={30} /> : <ScanLine size={30} />}</div>
      <div>
        <span className="portal-kicker">Staff tool</span>
        <h2>{validated ? "Reward accepted" : "Validate a member reward"}</h2>
        <p>{validated ? "Demo code ACQ-4827 was marked as used. Live validation will be connected to the auditable redemption service." : "Enter the short code shown in the renter's Accqui wallet."}</p>
      </div>
      {!validated ? (
        <form onSubmit={(event) => { event.preventDefault(); if (code.trim()) setValidated(true); }}>
          <label htmlFor="reward-code">Reward code</label>
          <div><input id="reward-code" value={code} onChange={(event) => setCode(event.target.value.toUpperCase())} placeholder="ACQ-4827" maxLength={12} /><button type="submit">Validate</button></div>
        </form>
      ) : <button className="portal-secondary" onClick={() => { setValidated(false); setCode(""); }}>Validate another</button>}
    </div>
  );
}

