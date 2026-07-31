"use client";

import { useRef, useState } from "react";

const EXAMPLES = [
  "Dental practices in Austin, Texas with their own website",
  "Independent coffee roasters in Portland, Oregon",
  "Boutique marketing agencies in Toronto",
  "Veterinary clinics within 20km of Manchester, UK",
];

export function PromptBar({
  onRun,
  onStop,
  running,
  disabled,
}: {
  onRun: (prompt: string) => void;
  onStop: () => void;
  running: boolean;
  disabled?: boolean;
}) {
  const [value, setValue] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const submit = () => {
    const prompt = value.trim();
    if (!prompt || running || disabled) return;
    onRun(prompt);
  };

  const useExample = (example: string) => {
    setValue(example);
    textareaRef.current?.focus();
  };

  return (
    <div className="border border-line bg-panel">
      <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-end">
        <div className="flex-1">
          <label
            htmlFor="prompt"
            className="mb-2 block font-mono text-[11px] tracking-[0.14em] text-muted uppercase"
          >
            Describe your ideal customer
          </label>
          <textarea
            id="prompt"
            ref={textareaRef}
            rows={2}
            value={value}
            disabled={running || disabled}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              // Enter runs; Shift+Enter adds a newline.
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
            placeholder="Family-run bakeries in Brooklyn that do wholesale…"
            className="w-full resize-none border border-line bg-ink px-3 py-2.5 text-[14px] leading-relaxed text-fg placeholder:text-faint focus:border-gold focus:outline-none disabled:opacity-60"
          />
        </div>

        {running ? (
          <button
            type="button"
            onClick={onStop}
            className="h-[52px] shrink-0 border border-line px-6 font-mono text-[12px] tracking-wide text-muted uppercase transition-colors hover:border-rose hover:text-rose"
          >
            Stop
          </button>
        ) : (
          <button
            type="button"
            onClick={submit}
            disabled={!value.trim() || disabled}
            className="h-[52px] shrink-0 border border-gold bg-gold px-8 font-mono text-[12px] font-medium tracking-wide text-ink uppercase transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-30"
          >
            Find leads
          </button>
        )}
      </div>

      {!running && (
        <div className="flex flex-wrap items-center gap-2 border-t border-line-soft px-4 py-2.5">
          <span className="font-mono text-[10px] tracking-[0.12em] text-faint uppercase">Try</span>
          {EXAMPLES.map((example) => (
            <button
              key={example}
              type="button"
              onClick={() => useExample(example)}
              className="border border-line-soft px-2 py-1 text-[11px] text-muted transition-colors hover:border-gold hover:text-gold"
            >
              {example}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
