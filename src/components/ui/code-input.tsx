"use client";

import { useEffect, useRef, useState } from "react";

/**
 * A short number typed one box per digit: a PIN (hidden as dots) or a code
 * from an email. One real input sits over the boxes, so the number pad,
 * pasting and the phone's "code from Mail" suggestion all work. It calls
 * onComplete on the last digit; give it a new `key` to clear it.
 */
export function CodeInput({
  length,
  label,
  hidden = false,
  disabled = false,
  invalid = false,
  onComplete,
}: {
  length: number;
  /** Read out by screen readers. */
  label: string;
  /** Dots instead of digits (a PIN). */
  hidden?: boolean;
  disabled?: boolean;
  invalid?: boolean;
  onComplete: (code: string) => void;
}) {
  const [value, setValue] = useState("");
  const [focused, setFocused] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  // Ready to type as soon as it's usable. autoFocus isn't enough: the next
  // step can appear while the last one is still finishing, so still disabled.
  useEffect(() => {
    if (!disabled) input.current?.focus();
  }, [disabled]);
  return (
    <div className="relative mx-auto w-fit">
      <div aria-hidden className={`flex justify-center gap-2 ${disabled ? "opacity-40" : ""}`}>
        {Array.from({ length }, (_, i) => {
          const active = focused && !disabled && i === Math.min(value.length, length - 1);
          return (
            <span
              key={i}
              className={`flex h-14 w-11 items-center justify-center rounded-control bg-surface-elevated text-title-2 tabular-nums text-foreground outline outline-[1.5px] -outline-offset-[1.5px] transition-[outline-color] duration-150 ease-out ${
                invalid && !value ? "outline-no" : active ? "outline-foreground" : "outline-line-strong"
              }`}
            >
              {value[i] && (hidden ? <span className="h-3 w-3 rounded-full bg-foreground" /> : value[i])}
            </span>
          );
        })}
      </div>
      <input
        ref={input}
        type="text"
        inputMode="numeric"
        pattern="[0-9]*"
        // A PIN is never offered to a password manager or autofill.
        autoComplete={hidden ? "off" : "one-time-code"}
        data-1p-ignore={hidden || undefined}
        data-lpignore={hidden || undefined}
        aria-label={label}
        aria-invalid={invalid || undefined}
        value={value}
        disabled={disabled}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onChange={(e) => {
          const next = e.target.value.replace(/\D/g, "").slice(0, length);
          setValue(next);
          if (next.length === length && next !== value) onComplete(next);
        }}
        className="absolute inset-0 h-full w-full cursor-text text-body-lg opacity-0"
        style={hidden ? ({ WebkitTextSecurity: "disc" } as React.CSSProperties) : undefined}
      />
    </div>
  );
}
