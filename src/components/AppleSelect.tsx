import React, {
  Children,
  isValidElement,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';

export interface AppleSelectOption {
  value: string;
  label: string;
  description?: string;
  disabled?: boolean;
  group?: string;
}

export interface AppleSelectProps {
  value?: string | number;
  defaultValue?: string | number;
  onChange?: (value: string) => void;
  options?: AppleSelectOption[];
  children?: React.ReactNode;
  placeholder?: string;
  className?: string;
  style?: React.CSSProperties;
  menuMinWidth?: number;
  disabled?: boolean;
  title?: string;
  id?: string;
  'aria-label'?: string;
  'data-testid'?: string;
  onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void;
}

function extractText(node: React.ReactNode): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractText).join('');
  if (isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractText(node.props.children);
  }
  return '';
}

function parseOptionsFromChildren(
  children: React.ReactNode,
  groupName?: string
): AppleSelectOption[] {
  const result: AppleSelectOption[] = [];
  Children.forEach(children, (child) => {
    if (!isValidElement(child)) return;
    if (child.type === React.Fragment) {
      const fragProps = child.props as { children?: React.ReactNode };
      result.push(...parseOptionsFromChildren(fragProps.children, groupName));
      return;
    }
    if (typeof child.type === 'string' && child.type === 'optgroup') {
      const props = child.props as { label?: string; children?: React.ReactNode };
      result.push(...parseOptionsFromChildren(props.children, props.label || ''));
      return;
    }
    if (typeof child.type === 'string' && child.type === 'option') {
      const props = child.props as {
        value?: string | number;
        disabled?: boolean;
        children?: React.ReactNode;
      };
      const label = extractText(props.children).trim();
      const val = props.value !== undefined ? String(props.value) : label;
      result.push({
        value: val,
        label: label || val,
        disabled: Boolean(props.disabled),
        group: groupName,
      });
    }
  });
  return result;
}

export const AppleSelect: React.FC<AppleSelectProps> = ({
  value,
  defaultValue,
  onChange,
  options,
  children,
  placeholder = '请选择…',
  className = '',
  style,
  menuMinWidth,
  disabled = false,
  title,
  id,
  'aria-label': ariaLabel,
  'data-testid': dataTestId,
  onClick,
}) => {
  const parsedOptions = useMemo<AppleSelectOption[]>(() => {
    if (options && options.length > 0) return options;
    return parseOptionsFromChildren(children);
  }, [options, children]);

  const [internalVal, setInternalVal] = useState<string>(
    defaultValue !== undefined ? String(defaultValue) : parsedOptions[0]?.value ?? ''
  );
  const currentValue = value !== undefined ? String(value) : internalVal;

  const [open, setOpen] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState(-1);
  const [menuPos, setMenuPos] = useState<{
    top: number;
    left: number;
    minWidth: number;
    maxHeight: number;
    openUp: boolean;
  } | null>(null);

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const selectedOption = useMemo(
    () => parsedOptions.find((o) => o.value === currentValue) || null,
    [parsedOptions, currentValue]
  );

  const computePosition = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const gap = 6;
    const desiredMinWidth = Math.max(menuMinWidth || 0, rect.width, 148);
    const estHeight = Math.min(310, Math.max(88, parsedOptions.length * 32 + 16));
    const spaceBelow = vh - rect.bottom - gap - 10;
    const spaceAbove = rect.top - gap - 10;
    const openUp = spaceBelow < estHeight && spaceAbove > spaceBelow;
    const maxHeight = Math.max(120, Math.min(320, openUp ? spaceAbove : spaceBelow));

    let left = rect.left;
    const maxRight = vw - 10;
    if (left + desiredMinWidth > maxRight) {
      left = Math.max(10, maxRight - desiredMinWidth);
    }

    setMenuPos({
      top: openUp ? rect.top - gap : rect.bottom + gap,
      left,
      minWidth: desiredMinWidth,
      maxHeight,
      openUp,
    });
  }, [menuMinWidth, parsedOptions.length]);

  useLayoutEffect(() => {
    if (!open) return;
    computePosition();
    const curIdx = parsedOptions.findIndex((o) => o.value === currentValue && !o.disabled);
    setHighlightIdx(curIdx >= 0 ? curIdx : parsedOptions.findIndex((o) => !o.disabled));
  }, [open, computePosition, parsedOptions, currentValue]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (
        (triggerRef.current && triggerRef.current.contains(t)) ||
        (menuRef.current && menuRef.current.contains(t))
      ) {
        return;
      }
      setOpen(false);
    };
    const handleScrollOrResize = (e: Event) => {
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) {
        return;
      }
      computePosition();
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus({ preventScroll: true });
      }
    };
    window.addEventListener('mousedown', handlePointerDown, true);
    window.addEventListener('resize', handleScrollOrResize);
    window.addEventListener('scroll', handleScrollOrResize, true);
    window.addEventListener('keydown', handleKey, true);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown, true);
      window.removeEventListener('resize', handleScrollOrResize);
      window.removeEventListener('scroll', handleScrollOrResize, true);
      window.removeEventListener('keydown', handleKey, true);
    };
  }, [open, computePosition]);

  useEffect(() => {
    if (!open || highlightIdx < 0) return;
    const activeEl = menuRef.current?.querySelector<HTMLElement>(
      `[data-opt-idx="${highlightIdx}"]`
    );
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [open, highlightIdx]);

  const commitValue = useCallback(
    (nextVal: string) => {
      if (value === undefined) setInternalVal(nextVal);
      onChange?.(nextVal);
      setOpen(false);
      triggerRef.current?.focus({ preventScroll: true });
    },
    [value, onChange]
  );

  const moveHighlight = useCallback(
    (delta: 1 | -1) => {
      if (parsedOptions.length === 0) return;
      let idx = highlightIdx;
      for (let step = 0; step < parsedOptions.length; step++) {
        idx = (idx + delta + parsedOptions.length) % parsedOptions.length;
        if (!parsedOptions[idx]?.disabled) {
          setHighlightIdx(idx);
          return;
        }
      }
    },
    [parsedOptions, highlightIdx]
  );

  const handleTriggerKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (open && highlightIdx >= 0 && parsedOptions[highlightIdx] && !parsedOptions[highlightIdx].disabled) {
        commitValue(parsedOptions[highlightIdx].value);
      } else {
        setOpen((v) => !v);
      }
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) setOpen(true);
      else moveHighlight(1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) setOpen(true);
      else moveHighlight(-1);
    }
  };

  // Group options preserving declaration order
  const groupedBlocks = useMemo(() => {
    const blocks: Array<{ group?: string; items: Array<{ opt: AppleSelectOption; idx: number }> }> = [];
    parsedOptions.forEach((opt, idx) => {
      const last = blocks[blocks.length - 1];
      if (last && last.group === opt.group) {
        last.items.push({ opt, idx });
      } else {
        blocks.push({ group: opt.group, items: [{ opt, idx }] });
      }
    });
    return blocks;
  }, [parsedOptions]);

  const displayLabel = selectedOption ? selectedOption.label : placeholder;

  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel || title}
        data-testid={dataTestId}
        disabled={disabled}
        title={title || displayLabel}
        style={style}
        className={`as-trigger nodrag nopan ${open ? 'is-open' : ''} ${className}`.trim()}
        onClick={(e) => {
          onClick?.(e);
          if (disabled) return;
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        onKeyDown={handleTriggerKeyDown}
      >
        <span className="as-trigger-label">{displayLabel}</span>
        <ChevronDown size={13} className="as-trigger-chevron" aria-hidden="true" />
      </button>

      {open &&
        menuPos &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            className={`as-popover nodrag nopan nowheel ${menuPos.openUp ? 'open-up' : 'open-down'}`}
            style={{
              position: 'fixed',
              top: menuPos.top,
              left: menuPos.left,
              minWidth: menuPos.minWidth,
              maxHeight: menuPos.maxHeight,
              transform: menuPos.openUp ? 'translateY(-100%)' : undefined,
            }}
            onMouseDown={(e) => e.stopPropagation()}
            onWheel={(e) => e.stopPropagation()}
          >
            <div className="as-popover-scroll">
              {groupedBlocks.map((block, bIdx) => (
                <div key={`${block.group || 'root'}-${bIdx}`} className="as-group">
                  {block.group && <div className="as-group-label">{block.group}</div>}
                  {block.items.map(({ opt, idx }) => {
                    const isSelected = opt.value === currentValue;
                    const isHighlighted = idx === highlightIdx;
                    return (
                      <button
                        key={`${opt.value}-${idx}`}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        disabled={opt.disabled}
                        data-opt-idx={idx}
                        className={`as-option ${isSelected ? 'is-selected' : ''} ${isHighlighted ? 'is-highlighted' : ''}`}
                        onMouseEnter={() => {
                          if (!opt.disabled) setHighlightIdx(idx);
                        }}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (!opt.disabled) commitValue(opt.value);
                        }}
                      >
                        <span className="as-option-main">
                          <span className="as-option-label">{opt.label}</span>
                          {opt.description && <span className="as-option-desc">{opt.description}</span>}
                        </span>
                        <span className="as-option-check" aria-hidden="true">
                          {isSelected && <Check size={13} strokeWidth={2.4} />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ))}
              {parsedOptions.length === 0 && <div className="as-empty">暂无可选项</div>}
            </div>
          </div>,
          document.body
        )}
    </>
  );
};

export default AppleSelect;
