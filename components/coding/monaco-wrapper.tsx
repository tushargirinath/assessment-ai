"use client";

import React, { useState, useEffect, useRef } from "react";
import dynamic from "next/dynamic";
import { loader } from "@monaco-editor/react";
import * as monaco from "monaco-editor";
import { Code2, Loader2, AlertCircle } from "lucide-react";

// Configure @monaco-editor/react to use locally bundled monaco-editor package (no CDN)
if (typeof window !== "undefined") {
  loader.config({ monaco });
}

interface MonacoWrapperProps {
  language: string;
  value: string;
  onChange: (value: string) => void;
  height?: string;
  readOnly?: boolean;
}

// Lazy load Monaco Editor with SSR disabled
const Editor = dynamic(() => import("@monaco-editor/react"), {
  ssr: false,
  loading: () => <EditorSkeleton />,
});

function EditorSkeleton() {
  return (
    <div className="flex flex-col h-full min-h-[420px] w-full items-center justify-center rounded border border-border bg-slate-900 text-slate-300 p-6 space-y-3">
      <Loader2 className="h-6 w-6 animate-spin text-blue-400" />
      <span className="text-xs font-mono text-slate-400">Loading code editor...</span>
      <div className="w-48 h-2 bg-slate-800 rounded animate-pulse" />
    </div>
  );
}

export function MonacoWrapper({
  language,
  value,
  onChange,
  height = "100%",
  readOnly = false,
}: MonacoWrapperProps) {
  const monacoLang = language.toLowerCase() === "python" ? "python" : "javascript";
  const [useFallback, setUseFallback] = useState(false);
  const [isLoaded, setIsLoaded] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  // 5-second timeout safeguard: if Monaco has not mounted within 5 seconds, switch to textarea fallback
  useEffect(() => {
    if (isLoaded || useFallback) return;

    const timer = setTimeout(() => {
      if (!isLoaded) {
        console.warn("Monaco editor load timed out after 5s. Falling back to plain text editor.");
        setUseFallback(true);
      }
    }, 5000);

    return () => clearTimeout(timer);
  }, [isLoaded, useFallback]);

  // Handle Tab key in fallback textarea (inserts spaces instead of losing focus)
  const handleTextareaKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Tab") {
      e.preventDefault();
      const textarea = textareaRef.current;
      if (!textarea) return;

      const indentSize = monacoLang === "python" ? 4 : 2;
      const spaces = " ".repeat(indentSize);
      const start = textarea.selectionStart;
      const end = textarea.selectionEnd;

      const updated = value.substring(0, start) + spaces + value.substring(end);
      onChange(updated);

      requestAnimationFrame(() => {
        textarea.selectionStart = textarea.selectionEnd = start + indentSize;
      });
    }
  };

  if (useFallback) {
    return (
      <div className="flex flex-col h-full min-h-[420px] w-full rounded-lg overflow-hidden border border-border bg-slate-900 text-slate-100">
        <div className="flex items-center justify-between px-3 py-1.5 bg-slate-800 border-b border-slate-700 text-[11px] text-slate-300">
          <div className="flex items-center gap-1.5">
            <Code2 className="h-3.5 w-3.5 text-blue-400" />
            <span className="font-mono font-medium uppercase">{monacoLang}</span>
            <span>(Standard text mode)</span>
          </div>
          <span className="text-slate-400">Tab key inserts spaces</span>
        </div>
        <textarea
          ref={textareaRef}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={handleTextareaKeyDown}
          readOnly={readOnly}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          className="flex-1 w-full h-full min-h-[380px] p-4 font-mono text-xs leading-relaxed bg-slate-900 text-slate-100 focus:outline-none resize-none border-none"
          placeholder={`Write your ${monacoLang} code here...`}
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full min-h-[420px] w-full rounded-lg overflow-hidden border border-border shadow-sm bg-slate-900">
      <Editor
        height={height}
        language={monacoLang}
        value={value}
        onChange={(val) => onChange(val ?? "")}
        onMount={() => setIsLoaded(true)}
        theme="vs-dark"
        options={{
          minimap: { enabled: false },
          fontSize: 13,
          lineNumbers: "on",
          scrollBeyondLastLine: false,
          automaticLayout: true,
          tabSize: monacoLang === "python" ? 4 : 2,
          wordWrap: "on",
          readOnly,
          padding: { top: 12, bottom: 12 },
        }}
      />
    </div>
  );
}
