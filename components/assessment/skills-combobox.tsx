"use client";

import * as React from "react";
import { SkillDTO } from "@/lib/dto/catalog.dto";
import { X, Search, Check, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

interface SkillsComboboxProps {
  jobTitleId?: string;
  selectedSkills: SkillDTO[];
  onChange: (skills: SkillDTO[]) => void;
  className?: string;
}

export function SkillsCombobox({
  jobTitleId,
  selectedSkills,
  onChange,
  className,
}: SkillsComboboxProps) {
  const [query, setQuery] = React.useState("");
  const [results, setResults] = React.useState<SkillDTO[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [isOpen, setIsOpen] = React.useState(false);
  const containerRef = React.useRef<HTMLDivElement>(null);

  // Search skills with debounce
  React.useEffect(() => {
    let active = true;
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const params = new URLSearchParams();
        if (query) params.set("q", query);
        if (jobTitleId) params.set("jobTitleId", jobTitleId);

        const res = await fetch(`/api/skills/search?${params.toString()}`);
        if (res.ok) {
          const data = await res.json();
          if (active) {
            setResults(data.skills || []);
          }
        }
      } catch (err) {
        console.error("Failed to search skills:", err);
      } finally {
        if (active) setLoading(false);
      }
    }, 250);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query, jobTitleId]);

  // Click outside to close dropdown
  React.useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setIsOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  function handleSelect(skill: SkillDTO) {
    if (selectedSkills.some((s) => s.id === skill.id)) {
      onChange(selectedSkills.filter((s) => s.id !== skill.id));
    } else {
      onChange([...selectedSkills, skill]);
    }
  }

  function handleRemove(skillId: string) {
    onChange(selectedSkills.filter((s) => s.id !== skillId));
  }

  return (
    <div ref={containerRef} className={cn("relative w-full space-y-2", className)}>
      <label className="text-xs font-semibold text-text uppercase tracking-wider">
        Skills To Focus On
      </label>

      {/* Selected Chips */}
      {selectedSkills.length > 0 && (
        <div className="flex flex-wrap gap-2 mb-2">
          {selectedSkills.map((skill) => (
            <span
              key={skill.id}
              className="inline-flex items-center gap-1.5 rounded-full border border-brand-100 bg-brand-50 px-3 py-1 text-xs font-medium text-brand-600"
            >
              {skill.name}
              <button
                type="button"
                onClick={() => handleRemove(skill.id)}
                className="hover:text-brand-700 focus:outline-none"
                aria-label={`Remove ${skill.name}`}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </span>
          ))}
        </div>
      )}

      {/* Input Field */}
      <div className="relative">
        <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted" />
        <input
          type="text"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setIsOpen(true);
          }}
          onFocus={() => setIsOpen(true)}
          placeholder="Search canonical skills (e.g., React, SQL, SEO)..."
          className="flex h-12 w-full rounded-input border border-border bg-white pl-10 pr-10 text-sm text-text transition-colors placeholder:text-text-muted hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600"
        />
        {loading && (
          <Loader2 className="absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-text-muted" />
        )}
      </div>

      {/* Dropdown Results */}
      {isOpen && (
        <div className="absolute z-30 mt-1 max-h-60 w-full overflow-auto rounded-card border border-border bg-white py-1 shadow-lg">
          {loading && results.length === 0 ? (
            <div className="flex items-center justify-center p-4 text-xs text-text-muted">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              Searching skills...
            </div>
          ) : results.length === 0 ? (
            <div className="p-4 text-center text-sm text-text-muted">
              No matching skill available.
            </div>
          ) : (
            results.map((skill) => {
              const isSelected = selectedSkills.some((s) => s.id === skill.id);
              return (
                <div
                  key={skill.id}
                  onClick={() => handleSelect(skill)}
                  className={cn(
                    "flex cursor-pointer items-center justify-between px-4 py-2.5 text-sm transition-colors hover:bg-brand-50",
                    isSelected && "bg-brand-50 font-medium text-brand-600"
                  )}
                >
                  <div className="flex flex-col">
                    <span>{skill.name}</span>
                    {skill.groupName && (
                      <span className="text-[11px] text-text-muted">
                        {skill.groupName}
                      </span>
                    )}
                  </div>
                  {isSelected && <Check className="h-4 w-4 text-brand-600" />}
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
