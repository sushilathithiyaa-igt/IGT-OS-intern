'use client';

import { useState, useEffect, useRef } from 'react';
import { deadlineText } from '@/lib/format';
import { dayOf, isDateOnly, istInstant, istTime, localDay } from '@/lib/taskDates';
import { createPortal } from 'react-dom';

interface DateTimePickerProps {
  value: string; // 'YYYY-MM-DD' (no time) or an ISO instant
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  error?: boolean;
}

export default function DateTimePicker({
  value,
  onChange,
  placeholder = 'Select date & time...',
  className = '',
  error = false,
}: DateTimePickerProps) {
  const [isOpen, setIsOpen] = useState(false);
  const triggerRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState({ top: 0, left: 0, width: 280 });

  // Everything here is Indian time. A deadline without a time stays just a day: no time is invented for it.
  const day0 = dayOf(value) || localDay();
  const [currentYear, setCurrentYear] = useState(Number(day0.slice(0, 4)));
  const [currentMonth, setCurrentMonth] = useState(Number(day0.slice(5, 7)) - 1);
  const [selectedDate, setSelectedDate] = useState(dayOf(value));
  const [withTime, setWithTime] = useState(false);
  const [selectedHours, setSelectedHours] = useState(18);
  const [selectedMinutes, setSelectedMinutes] = useState(0);

  // Sync internal state when prop value changes
  useEffect(() => {
    const day = dayOf(value);
    setSelectedDate(day);
    if (!day) return;
    setCurrentYear(Number(day.slice(0, 4)));
    setCurrentMonth(Number(day.slice(5, 7)) - 1);
    const timed = !isDateOnly(value);
    setWithTime(timed);
    if (timed) { const t = istTime(new Date(value)); setSelectedHours(t.h); setSelectedMinutes(t.m); }
  }, [value]);

  // Position popover relative to trigger element with smart flip positioning
  const placePopover = () => {
    if (triggerRef.current) {
      const rect = triggerRef.current.getBoundingClientRect();
      const popoverWidth = 310;
      const popoverHeight = 350;

      const spaceBelow = window.innerHeight - rect.bottom;
      const spaceAbove = rect.top;

      let top = rect.bottom + window.scrollY + 6;
      // If there's not enough room below, open above the input field
      if (spaceBelow < popoverHeight && spaceAbove > spaceBelow) {
        top = rect.top + window.scrollY - popoverHeight - 6;
      }

      const left = Math.min(rect.left + window.scrollX, window.innerWidth - popoverWidth - 16);

      setCoords({
        top: Math.max(8, top),
        left: Math.max(16, left),
        width: popoverWidth,
      });
    }
  };

  const handleOpenPopover = () => {
    placePopover();
    setIsOpen(!isOpen);
  };

  // Close popover when clicking outside trigger or popover
  useEffect(() => {
    if (!isOpen) return;

    function handleClickOutside(event: MouseEvent) {
      if (
        triggerRef.current &&
        !triggerRef.current.contains(event.target as Node) &&
        popoverRef.current &&
        !popoverRef.current.contains(event.target as Node)
      ) {
        setIsOpen(false);
      }
    }

    function handleScroll(event: Event) {
      if (popoverRef.current && event.target instanceof Node && popoverRef.current.contains(event.target)) {
        return;
      }
      // Follow the field instead of closing: in a scrolling form, leftover scroll movement would shut the picker as it opens
      placePopover();
    }

    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('scroll', handleScroll, true);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [isOpen]);

  // Helper calendar calculations
  const monthNames = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
  ];

  const daysInMonth = new Date(currentYear, currentMonth + 1, 0).getDate();
  const firstDayOfWeek = new Date(currentYear, currentMonth, 1).getDay();

  const handlePrevMonth = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (currentMonth === 0) {
      setCurrentMonth(11);
      setCurrentYear(currentYear - 1);
    } else {
      setCurrentMonth(currentMonth - 1);
    }
  };

  const handleNextMonth = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (currentMonth === 11) {
      setCurrentMonth(0);
      setCurrentYear(currentYear + 1);
    } else {
      setCurrentMonth(currentMonth + 1);
    }
  };

  const handleConfirm = (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();

    if (!selectedDate) return;
    onChange(withTime ? istInstant(selectedDate, selectedHours, selectedMinutes) : selectedDate);
    setIsOpen(false);
  };

  const handleClear = (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    onChange('');
    setIsOpen(false);
  };

  // Format display string
  const formatDisplay = () => {
    if (!value) return '';
    return deadlineText(value);
  };

  // Convert hours to 12h format for UI display
  const isPM = selectedHours >= 12;
  const displayHours12 = selectedHours % 12 === 0 ? 12 : selectedHours % 12;

  return (
    <div className="relative w-full" onClick={e => e.stopPropagation()}>
      {/* Input trigger box */}
      <div
        ref={triggerRef}
        onClick={handleOpenPopover}
        role="button"
        tabIndex={0}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handleOpenPopover(); } }}
        className={`input-base flex items-center justify-between cursor-pointer select-none ${
          error ? 'border-[var(--c-error)]' : ''
        } ${className}`}
      >
        <span className={`text-[13px] ${value ? 'text-[var(--c-text)] font-medium' : 'text-[var(--c-text-3)]'}`}>
          {value ? formatDisplay() : placeholder}
        </span>
        <span className="material-symbols-outlined text-[18px]" style={{ color: 'var(--c-text-3)' }}>
          calendar_today
        </span>
      </div>

      {/* Floating Popover Portal */}
      {isOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={popoverRef}
            onClick={e => e.stopPropagation()}
            className="fixed z-[999] rounded-2xl p-4 border flex flex-col"
            style={{
              top: coords.top,
              left: coords.left,
              width: coords.width,
              background: 'var(--c-surface)',
              borderColor: 'var(--c-border-strong)',
              boxShadow: 'var(--shadow-modal)',
            }}
          >
            {/* Header: Month & Year navigation with scrollable selectors */}
            <div className="flex items-center justify-between mb-3 pb-2 border-b border-[var(--c-border)]">
              <div className="flex items-center gap-1">
                <select
                  aria-label="Month"
                  value={currentMonth}
                  onChange={e => {
                    e.stopPropagation();
                    setCurrentMonth(Number(e.target.value));
                  }}
                  className="bg-transparent font-bold text-[13px] text-[var(--c-text)] cursor-pointer outline-none hover:text-[var(--c-primary)] transition-colors"
                >
                  {monthNames.map((m, idx) => (
                    <option key={m} value={idx} className="bg-[var(--c-surface)] text-[var(--c-text)]">
                      {m}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Year"
                  value={currentYear}
                  onChange={e => {
                    e.stopPropagation();
                    setCurrentYear(Number(e.target.value));
                  }}
                  className="bg-transparent font-bold text-[13px] text-[var(--c-text)] cursor-pointer outline-none hover:text-[var(--c-primary)] transition-colors"
                >
                  {Array.from({ length: 20 }).map((_, idx) => {
                    const yr = 2020 + idx;
                    return (
                      <option key={yr} value={yr} className="bg-[var(--c-surface)] text-[var(--c-text)]">
                        {yr}
                      </option>
                    );
                  })}
                </select>
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={handlePrevMonth}
                  aria-label="Previous month"
                  className="p-1 rounded-lg hover:bg-[var(--c-surface-2)] text-[var(--c-text-2)] transition-colors"
                >
                  <span className="material-symbols-outlined text-[18px]">chevron_left</span>
                </button>
                <button
                  type="button"
                  onClick={handleNextMonth}
                  aria-label="Next month"
                  className="p-1 rounded-lg hover:bg-[var(--c-surface-2)] text-[var(--c-text-2)] transition-colors"
                >
                  <span className="material-symbols-outlined text-[18px]">chevron_right</span>
                </button>
              </div>
            </div>

            {/* Scrollable Calendar & Time Body */}
            <div className="flex-1 overflow-y-auto max-h-[240px] custom-scrollbar pr-1 my-1">
              {/* Days of Week Header */}
              <div className="grid grid-cols-7 text-center mb-1 text-[11px] font-bold text-[var(--c-text-3)]">
                <span>Su</span>
                <span>Mo</span>
                <span>Tu</span>
                <span>We</span>
                <span>Th</span>
                <span>Fr</span>
                <span>Sa</span>
              </div>

              {/* Day Grid */}
              <div className="grid grid-cols-7 text-center gap-1 mb-3">
                {/* Empty padding cells */}
                {Array.from({ length: firstDayOfWeek }).map((_, i) => (
                  <div key={`empty-${i}`} className="h-8" />
                ))}

                {/* Month Days */}
                {Array.from({ length: daysInMonth }).map((_, i) => {
                  const day = i + 1;
                  const date = `${currentYear}-${String(currentMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
                  const isSelected = selectedDate === date;
                  const isToday = localDay() === date;

                  return (
                    <button
                      key={`day-${day}`}
                      type="button"
                      aria-pressed={isSelected}
                      onClick={e => {
                        e.stopPropagation();
                        setSelectedDate(date);
                      }}
                      className={`h-8 w-8 mx-auto flex items-center justify-center rounded-lg text-[12px] font-semibold transition-colors ${
                        isSelected
                          ? 'bg-[var(--c-primary)] text-[var(--c-on-primary)] font-bold'
                          : isToday
                          ? 'border border-[var(--c-primary)] text-[var(--c-primary)]'
                          : 'text-[var(--c-text)] hover:bg-[var(--c-surface-2)]'
                      }`}
                    >
                      {day}
                    </button>
                  );
                })}
              </div>

              {/* Time Selector Section */}
              <div className="pt-2 border-t border-[var(--c-border)] flex items-center justify-between">
                <label className="flex min-h-8 cursor-pointer items-center gap-2 text-label text-text-2">
                  <input type="checkbox" className="accent-[var(--c-primary)]" checked={withTime} onChange={e => setWithTime(e.target.checked)} />
                  Set a time
                </label>
                {withTime && <div className="flex items-center gap-1">
                  {/* Hours selector */}
                  <select
                    aria-label="Hour"
                    value={displayHours12}
                    onChange={e => {
                      e.stopPropagation();
                      const h12 = parseInt(e.target.value, 10);
                      const newH = isPM ? (h12 === 12 ? 12 : h12 + 12) : (h12 === 12 ? 0 : h12);
                      setSelectedHours(newH);
                    }}
                    className="input-base text-[12px] py-1 px-1.5 w-14 text-center cursor-pointer"
                  >
                    {Array.from({ length: 12 }).map((_, idx) => {
                      const h = idx + 1;
                      return (
                        <option key={`h-${h}`} value={h}>
                          {String(h).padStart(2, '0')}
                        </option>
                      );
                    })}
                  </select>

                  <span className="font-bold text-[14px] text-[var(--c-text-2)]">:</span>

                  {/* Minutes selector */}
                  <select
                    aria-label="Minute"
                    value={selectedMinutes}
                    onChange={e => {
                      e.stopPropagation();
                      setSelectedMinutes(parseInt(e.target.value, 10));
                    }}
                    className="input-base text-[12px] py-1 px-1.5 w-14 text-center cursor-pointer"
                  >
                    {Array.from({ length: 60 }).map((_, m) => (
                      <option key={`m-${m}`} value={m}>
                        {String(m).padStart(2, '0')}
                      </option>
                    ))}
                  </select>

                  {/* AM / PM Toggle button */}
                  <button
                    type="button"
                    onClick={e => {
                      e.stopPropagation();
                      if (isPM) {
                        setSelectedHours(selectedHours - 12);
                      } else {
                        setSelectedHours(selectedHours + 12);
                      }
                    }}
                    className="ml-1 px-2 py-1 rounded-lg text-meta font-bold border border-[var(--c-border)] bg-[var(--c-surface-2)] text-[var(--c-text)] hover:border-[var(--c-primary)]"
                  >
                    {isPM ? 'PM' : 'AM'}
                  </button>
                </div>}
              </div>
            </div>

            {/* Bottom Footer Actions: Clear & Confirm */}
            <div className="flex-shrink-0 pt-2 border-t border-[var(--c-border)] flex items-center justify-between">
              <button
                type="button"
                onClick={handleClear}
                className="text-[12px] font-semibold text-[var(--c-error)] hover:underline px-2 py-1 rounded-lg"
              >
                Clear
              </button>
              <button
                type="button"
                onClick={handleConfirm}
                disabled={!selectedDate}
                className="btn-primary text-[12px] font-bold px-4 py-1.5 rounded-lg shadow-sm"
              >
                Confirm
              </button>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
