import {
    useCallback,
    useEffect,
    useLayoutEffect,
    useRef,
    useState,
    type CSSProperties,
} from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { cn } from '@common/cn';
import './index.scss';

// ────────────────────────────────────────────────────────────────────────────
// Types
// ────────────────────────────────────────────────────────────────────────────

export interface SelectOption {
    /** 选项值 */
    value: string;
    /** 显示文本 */
    label: string;
    /** 是否禁用 */
    disabled?: boolean;
}

export interface SelectProps {
    /** 当前选中值 */
    value: string;
    /** 选项列表 */
    options: SelectOption[];
    /** 值变化回调 */
    onChange?: (value: string) => void;
    /** 占位文本 */
    placeholder?: string;
    /** 是否禁用 */
    disabled?: boolean;
    /** 额外 className */
    className?: string;
}

const DROPDOWN_GAP = 8;
const DROPDOWN_MAX_HEIGHT = 260;
const VIEWPORT_MARGIN = 8;

interface DropdownPosition {
    left: number;
    top?: number;
    bottom?: number;
    width: number;
    maxHeight: number;
    placement: 'down' | 'up';
}

/**
 * Select — 组合组件（自绘下拉）
 *
 * 下拉面板通过 portal 渲染到 body 并使用 fixed 定位，避免被弹窗 / 滚动容器裁剪。
 */
function Select({
    value,
    options,
    onChange,
    placeholder,
    disabled = false,
    className,
}: SelectProps) {
    const { t } = useTranslation();
    const resolvedPlaceholder = placeholder ?? t('common.select_hint');
    const [open, setOpen] = useState(false);
    const [position, setPosition] = useState<DropdownPosition | null>(null);
    const wrapperRef = useRef<HTMLDivElement>(null);
    const triggerRef = useRef<HTMLButtonElement>(null);
    const dropdownRef = useRef<HTMLDivElement>(null);

    const selected = options.find((opt) => opt.value === value);

    const updatePosition = useCallback(() => {
        const trigger = triggerRef.current;
        if (!trigger) return;

        const rect = trigger.getBoundingClientRect();
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const width = Math.min(Math.max(rect.width, 0), Math.max(0, vw - VIEWPORT_MARGIN * 2));
        const estimatedHeight = Math.min(DROPDOWN_MAX_HEIGHT, options.length * 40 + DROPDOWN_GAP);
        const spaceBelow = vh - rect.bottom - DROPDOWN_GAP;
        const spaceAbove = rect.top - DROPDOWN_GAP;
        const placement: 'down' | 'up' =
            spaceBelow < estimatedHeight && spaceAbove > spaceBelow ? 'up' : 'down';
        const maxHeight = Math.min(
            DROPDOWN_MAX_HEIGHT,
            Math.max(80, placement === 'up' ? spaceAbove : spaceBelow),
        );
        const left = Math.min(
            Math.max(rect.left, VIEWPORT_MARGIN),
            Math.max(VIEWPORT_MARGIN, vw - width - VIEWPORT_MARGIN),
        );

        if (placement === 'up') {
            setPosition({
                left,
                bottom: vh - rect.top + DROPDOWN_GAP,
                width,
                maxHeight,
                placement,
            });
        } else {
            setPosition({
                left,
                top: rect.bottom + DROPDOWN_GAP,
                width,
                maxHeight,
                placement,
            });
        }
    }, [options.length]);

    // ── 打开时计算位置，并在滚动 / 窗口变化时跟随 ──
    useLayoutEffect(() => {
        if (!open) {
            setPosition(null);
            return;
        }

        updatePosition();
        const handleScroll = (e: Event) => {
            const target = e.target;
            if (target instanceof Node && dropdownRef.current?.contains(target)) return;
            updatePosition();
        };
        window.addEventListener('resize', updatePosition);
        window.addEventListener('scroll', handleScroll, true);
        return () => {
            window.removeEventListener('resize', updatePosition);
            window.removeEventListener('scroll', handleScroll, true);
        };
    }, [open, updatePosition]);

    // ── 点击外部关闭 ──
    useEffect(() => {
        if (!open) return;

        const handler = (e: MouseEvent) => {
            const target = e.target as Node;
            if (wrapperRef.current?.contains(target) || dropdownRef.current?.contains(target)) {
                return;
            }
            setOpen(false);
        };

        window.addEventListener('mousedown', handler);
        return () => window.removeEventListener('mousedown', handler);
    }, [open]);

    // ── 打开时滚动到选中项 ──
    useEffect(() => {
        if (!open) return;
        const frame = requestAnimationFrame(() => {
            const el = dropdownRef.current?.querySelector('.is-selected');
            el?.scrollIntoView({ block: 'nearest' });
        });
        return () => cancelAnimationFrame(frame);
    }, [open]);

    // ── ESC 关闭（只关闭下拉，不关闭外层弹窗） ──
    useEffect(() => {
        if (!open) return;

        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key !== 'Escape') return;
            e.preventDefault();
            e.stopPropagation();
            setOpen(false);
        };

        document.addEventListener('keydown', handleKeyDown, true);
        return () => document.removeEventListener('keydown', handleKeyDown, true);
    }, [open]);

    // ── 禁用时收起 ──
    useEffect(() => {
        if (disabled) setOpen(false);
    }, [disabled]);

    const handleToggle = useCallback(() => {
        if (!disabled) setOpen((prev) => !prev);
    }, [disabled]);

    const handleSelect = useCallback(
        (optValue: string) => {
            onChange?.(optValue);
            setOpen(false);
        },
        [onChange],
    );

    const wrapperClassNames = cn('select', open && 'is-open', disabled && 'is-disabled', className);
    const dropdownStyle: CSSProperties | undefined = position
        ? {
              left: position.left,
              top: position.top,
              bottom: position.bottom,
              width: position.width,
              maxHeight: position.maxHeight,
          }
        : undefined;

    return (
        <div ref={wrapperRef} className={wrapperClassNames}>
            {/* ── 触发器 ── */}
            <button
                ref={triggerRef}
                type="button"
                className="select__trigger"
                onClick={handleToggle}
                disabled={disabled}
                aria-haspopup="listbox"
                aria-expanded={open}
            >
                <span
                    className={cn('select__value', !selected && 'select__value--placeholder')}
                    title={selected?.label ?? resolvedPlaceholder}
                >
                    {selected?.label ?? resolvedPlaceholder}
                </span>
                <span className={cn('select__arrow', open && 'is-flipped')} aria-hidden="true">
                    ▾
                </span>
            </button>

            {/* ── 下拉面板（portal 到 body，fixed 定位，避免被容器裁剪） ── */}
            {open &&
                position &&
                createPortal(
                    <div
                        ref={dropdownRef}
                        className={cn(
                            'select__dropdown',
                            `select__dropdown--${position.placement}`,
                        )}
                        style={dropdownStyle}
                        role="listbox"
                    >
                        {options.map((opt) => {
                            const isSelected = opt.value === value;
                            const optClassNames = cn(
                                'select__option',
                                isSelected && 'is-selected',
                                opt.disabled && 'is-disabled',
                            );

                            return (
                                <button
                                    key={opt.value}
                                    type="button"
                                    role="option"
                                    aria-selected={isSelected}
                                    className={optClassNames}
                                    disabled={opt.disabled}
                                    title={opt.label}
                                    onClick={() => handleSelect(opt.value)}
                                >
                                    {opt.label}
                                </button>
                            );
                        })}
                    </div>,
                    document.body,
                )}
        </div>
    );
}

export { Select };
