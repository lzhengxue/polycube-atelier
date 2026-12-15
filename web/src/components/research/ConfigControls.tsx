/**
 * 研究面板可复用控件：分段选择 / 字段 / 开关 / 折叠高级设置 / 对称群 / 策略 / 时间预算。
 * 仅负责呈现与 onChange，不直接读写 store。
 */
import type { ReactNode } from 'react';
import { ChevronDown, Timer } from 'lucide-react';
import type { Strategy, Symmetry } from '../../types';
import {
  HEURISTIC_BUDGET_OPTIONS,
  PERIOD_BUDGET_OPTIONS,
  STRATEGY_OPTIONS,
  SYMMETRY_OPTIONS,
  TIME_OPTIONS,
  symmetryLabel,
  strategyLabel,
  type TimeSec,
} from './researchModel';

export interface SegOption<T extends string | number> {
  value: T;
  label: ReactNode;
  title?: string;
  testid?: string;
}

interface SegmentedProps<T extends string | number> {
  value: T;
  options: SegOption<T>[];
  onChange: (value: T) => void;
  ariaLabel: string;
  testid?: string;
  className?: string;
  disabled?: boolean;
}

export function Segmented<T extends string | number>({
  value,
  options,
  onChange,
  ariaLabel,
  testid,
  className,
  disabled = false,
}: SegmentedProps<T>) {
  return (
    <div
      className={`rseg ${className ?? ''}`}
      role="group"
      aria-label={ariaLabel}
      data-testid={testid}
      data-value={String(value)}
    >
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={String(option.value)}
            type="button"
            className={`rseg-btn ${active ? 'is-active' : ''}`}
            aria-pressed={active}
            data-testid={option.testid}
            data-active={active ? 'true' : 'false'}
            title={option.title}
            disabled={disabled}
            onClick={() => {
              if (!active) onChange(option.value);
            }}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

export function Field({
  label,
  hint,
  children,
  action,
  testid,
}: {
  label: ReactNode;
  hint?: ReactNode;
  children: ReactNode;
  action?: ReactNode;
  testid?: string;
}) {
  return (
    <div className="rfield" data-testid={testid}>
      <div className="rfield-labelrow">
        <span className="field-label">{label}</span>
        {action}
      </div>
      {children}
      {hint ? <p className="rfield-hint">{hint}</p> : null}
    </div>
  );
}

export function Switch({
  checked,
  onChange,
  testid,
  label,
  hint,
  disabled = false,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  testid?: string;
  label: ReactNode;
  hint?: ReactNode;
  disabled?: boolean;
}) {
  return (
    <label className={`rswitch ${disabled ? 'is-disabled' : ''}`}>
      <input
        type="checkbox"
        data-testid={testid}
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="rswitch-text">
        <span className="rswitch-label">{label}</span>
        {hint ? <span className="rswitch-hint">{hint}</span> : null}
      </span>
    </label>
  );
}

export function Advanced({
  children,
  testid,
  label = '高级设置',
  summary,
  defaultOpen = false,
}: {
  children: ReactNode;
  testid?: string;
  label?: string;
  summary?: ReactNode;
  defaultOpen?: boolean;
}) {
  return (
    <details className="radv" data-testid={testid} open={defaultOpen || undefined}>
      <summary>
        <ChevronDown size={13} className="radv-chev" aria-hidden="true" />
        <span>{label}</span>
        {summary ? <span className="radv-summary">{summary}</span> : null}
      </summary>
      <div className="radv-body">{children}</div>
    </details>
  );
}

export function SymmetryControl({
  value,
  onChange,
  testid,
  disabled = false,
}: {
  value: Symmetry;
  onChange: (value: Symmetry) => void;
  testid: string;
  disabled?: boolean;
}) {
  return (
    <Segmented
      ariaLabel="对称群"
      testid={testid}
      value={value}
      disabled={disabled}
      onChange={(next) => onChange(next as Symmetry)}
      options={SYMMETRY_OPTIONS.map((option) => ({
        value: option.value,
        label: option.label,
        title: option.title,
        testid: `symmetry-${option.value}`,
      }))}
    />
  );
}

export function StrategyControl({
  kind,
  value,
  onChange,
  testid,
  disabled = false,
}: {
  kind: 'infinite' | 'finite';
  value: Strategy;
  onChange: (value: Strategy) => void;
  testid: string;
  disabled?: boolean;
}) {
  const options = STRATEGY_OPTIONS[kind];
  const current = options.find((option) => option.value === value) ?? options[0];
  return (
    <div className="rstrategy">
      <Segmented
        ariaLabel="搜索策略"
        testid={testid}
        value={value}
        disabled={disabled}
        onChange={(next) => onChange(next as Strategy)}
        options={options.map((option) => ({
          value: option.value,
          label: option.label,
          title: option.desc,
          testid: `strategy-${option.value}`,
        }))}
      />
      <p className="rfield-hint rstrategy-desc">
        <span className="rstrategy-name">{strategyLabel(kind, current.value)}</span> · {current.desc}
      </p>
    </div>
  );
}

export function TimeControl({
  value,
  onChange,
  testid,
  disabled = false,
}: {
  value: TimeSec;
  onChange: (value: TimeSec) => void;
  testid: string;
  disabled?: boolean;
}) {
  return (
    <Segmented
      ariaLabel="时间预算"
      testid={testid}
      value={value}
      disabled={disabled}
      onChange={(next) => onChange(next as TimeSec)}
      options={TIME_OPTIONS.map((seconds) => ({
        value: seconds,
        label: (
          <>
            <Timer size={11} aria-hidden="true" />
            {seconds}s
          </>
        ),
        title: `时间预算 ${seconds} 秒`,
      }))}
    />
  );
}

export function BudgetControl({
  value,
  onChange,
  testid,
  kind,
  disabled = false,
}: {
  value: number;
  onChange: (value: number) => void;
  testid: string;
  kind: 'period' | 'heuristic';
  disabled?: boolean;
}) {
  const options = kind === 'period' ? PERIOD_BUDGET_OPTIONS : HEURISTIC_BUDGET_OPTIONS;
  return (
    <Segmented
      ariaLabel={kind === 'period' ? '周期预算' : '启发式预算'}
      testid={testid}
      value={value}
      disabled={disabled}
      onChange={(next) => onChange(Number(next))}
      options={options.map((budget) => ({
        value: budget,
        label: (
          <>
            {budget}
            <span className="rseg-unit">格</span>
          </>
        ),
        title: `${kind === 'period' ? '周期盒体积上限' : '启发式周期盒体积上限'} ${budget} 格`,
      }))}
    />
  );
}

/** 当前运行配置的紧凑摘要（用于空状态 / 页脚）。 */
export function symmetryShort(value: Symmetry): string {
  return symmetryLabel(value);
}
