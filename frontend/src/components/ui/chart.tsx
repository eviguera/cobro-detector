'use client'

import * as React from 'react'
import * as RechartsPrimitive from 'recharts'
import { cn } from '@/lib/utils'

// Format: { [key: string]: { label?, icon?, color? } }
export type ChartConfig = {
  [key: string]: {
    label?: React.ReactNode
    icon?: React.ComponentType
  } & (
    | { color?: string; theme?: never }
    | { color?: never; theme: Record<string, string> }
  )
}

type ChartContextProps = {
  config: ChartConfig
}

const ChartContext = React.createContext<ChartContextProps | null>(null)

function useChart() {
  const context = React.useContext(ChartContext)
  if (!context) throw new Error('useChart must be used within a <ChartContainer />')
  return context
}

export function ChartContainer({
  id,
  className,
  children,
  config,
  ...props
}: React.ComponentProps<'div'> & {
  config: ChartConfig
  children: React.ReactElement
}) {
  const uniqueId = React.useId()
  const chartId = `chart-${id || uniqueId.replace(/:/g, '')}`

  return (
    <ChartContext.Provider value={{ config }}>
      <div
        data-chart={chartId}
        className={cn(
          'flex aspect-video justify-center text-xs [&_.recharts-cartesian-axis-tick_text]:fill-muted-foreground [&_.recharts-cartesian-grid_line[stroke="#ccc"]]:stroke-border/50 [&_.recharts-curve.recharts-tooltip-cursor]:stroke-border [&_.recharts-dot[stroke="#fff"]]:stroke-transparent [&_.recharts-layer]:outline-none [&_.recharts-polar-grid_[stroke="#ccc"]]:stroke-border [&_.recharts-radial-bar-background-sector]:fill-muted [&_.recharts-rectangle.recharts-tooltip-cursor]:fill-muted [&_.recharts-reference-line_[stroke="#ccc"]]:stroke-border [&_.recharts-sector[stroke="#fff"]]:stroke-transparent [&_.recharts-sector]:outline-none [&_.recharts-surface]:outline-none',
          className
        )}
        {...props}
      >
        <ChartStyle config={config} />
        <RechartsPrimitive.ResponsiveContainer>
          {children}
        </RechartsPrimitive.ResponsiveContainer>
      </div>
    </ChartContext.Provider>
  )
}

export function ChartStyle({ config }: { config: ChartConfig }) {
  const colorConfig = Object.entries(config).filter(([, c]) => c.theme || c.color)

  if (!colorConfig.length) return null

  return (
    <style
      dangerouslySetInnerHTML={{
        __html: Object.entries(config)
          .filter(([, c]) => c.color || c.theme)
          .map(([key, itemConfig]) => {
            const color = itemConfig.color || itemConfig.theme?.['light']
            return color ? `--color-${key}: ${color};` : null
          })
          .filter(Boolean)
          .join('\n'),
      }}
    />
  )
  // Note: full theming (dark) handled by CSS vars in globals.css; this sets base.
}

export const ChartTooltip = RechartsPrimitive.Tooltip

export function ChartTooltipContent({
  active,
  payload,
  className,
  indicator = 'dot',
  hideLabel = false,
  hideIndicator = false,
  label,
  labelFormatter,
  labelClassName,
  formatter,
  color,
  nameKey,
  labelKey,
}: {
  active?: boolean
  payload?: Array<Record<string, unknown>>
  className?: string
  indicator?: 'line' | 'dot' | 'dashed'
  hideLabel?: boolean
  hideIndicator?: boolean
  label?: React.ReactNode
  labelFormatter?: (value: unknown, payload: unknown) => React.ReactNode
  labelClassName?: string
  formatter?: (value: unknown, name: unknown, item: unknown, index: number, payload: unknown) => React.ReactNode
  color?: string
  nameKey?: string
  labelKey?: string
}) {
  const { config } = useChart()

  const tooltipLabel = React.useMemo<React.ReactNode>(() => {
    if (hideLabel) return null
    const [item] = (payload as Array<Record<string, unknown>>) ?? []
    const key = (labelKey || item?.dataKey || item?.name || 'value') as string
    const itemConfig = config[key as keyof ChartConfig]
    const value =
      label ||
      (itemConfig?.label as React.ReactNode) ||
      (labelKey ? (item as Record<string, unknown>)?.[labelKey] : undefined)

    if (labelFormatter) {
      return labelFormatter(value, payload) as React.ReactNode
    }
    return value as React.ReactNode
  }, [label, labelKey, payload, hideLabel, config, labelFormatter])

  if (!active || !payload?.length) return null

  return (
    <div
      className={cn(
        'grid min-w-[8rem] items-start gap-1.5 rounded-xl border border-border bg-card px-3 py-2 text-xs shadow-lift',
        className
      )}
    >
      {!hideLabel && tooltipLabel != null && (
        <div className={cn('font-medium text-foreground', labelClassName)}>{tooltipLabel}</div>
      )}
      <div className="grid gap-1">
        {payload.map((item, index) => {
          const key = (nameKey || (item.dataKey as string) || (item.name as string) || 'value') as string
          const itemConfig = config[key as keyof ChartConfig]
          const indicatorColor = color || (item.color as string) || (itemConfig?.color as string)

          return (
            <div
              key={index}
              className="flex w-full flex-wrap items-stretch gap-2 [&>svg]:h-2.5 [&>svg]:w-2.5 [&>svg]:text-muted-foreground"
            >
              {!hideIndicator && (
                <div
                  className={cn(
                    'shrink-0 rounded-[2px] border-[--color-border] bg-[--color-bg]',
                    {
                      'h-2.5 w-2.5': indicator === 'dot',
                      'w-1 rounded-full': indicator === 'line',
                      'w-0 border-[1.5px] border-dashed bg-transparent': indicator === 'dashed',
                    }
                  )}
                  style={
                    {
                      backgroundColor: indicatorColor,
                      borderColor: indicatorColor,
                      '--color-border': indicatorColor,
                      '--color-bg': indicatorColor,
                    } as React.CSSProperties
                  }
                />
              )}
              <div className="flex flex-1 justify-between leading-none items-center">
                <span className="text-muted-foreground">
                  {itemConfig?.label || (item.name as string) || key}
                </span>
                {item.value != null && (
                  <span className="font-mono font-medium tabular-nums text-foreground">
                    {formatter
                      ? formatter(item.value, item.name, item, index, item.payload)
                      : (item.value as React.ReactNode)}
                  </span>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

export const ChartLegend = RechartsPrimitive.Legend

export function ChartLegendContent({
  className,
  hideIcon = false,
  payload,
  verticalAlign = 'bottom',
  nameKey,
}: {
  className?: string
  hideIcon?: boolean
  payload?: Array<Record<string, unknown>>
  verticalAlign?: 'top' | 'bottom' | 'middle'
  nameKey?: string
}) {
  const { config } = useChart()
  if (!payload?.length) return null

  return (
    <div
      className={cn(
        'flex items-center justify-center gap-4',
        verticalAlign === 'top' ? 'pb-3' : 'pt-3',
        className
      )}
    >
      {payload.map((item, index) => {
        const key = (nameKey || (item.dataKey as string) || (item.value as string)) as string
        const itemConfig = config[key as keyof ChartConfig]
        return (
          <div
            key={index}
            className="flex items-center gap-1.5 [&>svg]:h-3 [&>svg]:w-3 [&>svg]:text-muted-foreground"
          >
            {!hideIcon && (
              <div
                className="h-2 w-2 shrink-0 rounded-[2px]"
                style={{ backgroundColor: item.color as string }}
              />
            )}
            {itemConfig?.label || (item.value as string)}
          </div>
        )
      })}
    </div>
  )
}
