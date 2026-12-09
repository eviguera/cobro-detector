'use client'

import { Bar, BarChart, CartesianGrid, Cell, XAxis, YAxis } from 'recharts'
import { ChartContainer, ChartTooltip, ChartTooltipContent } from '@/components/ui/chart'
import type { ChartConfig } from '@/components/ui/chart'
import { formatCLP } from '@/lib/utils'
import type { FindingGroup } from '@/lib/analysis-insights'

export interface TypeBreakdownProps {
  groups: FindingGroup[]
}

const COLORS = ['var(--danger-500)', 'var(--accent-gold-500)', 'var(--brand-500)', 'var(--success-500)', 'var(--brand-300)', 'var(--warning-500)']

const chartConfig: ChartConfig = {
  amount: { label: 'Monto recuperable', color: 'var(--brand-500)' },
}

function compact(value: number): string {
  if (value >= 1_000_000) {
    const millions = value / 1_000_000
    return `$${Number.isInteger(millions) ? millions : millions.toFixed(1)}M`
  }
  if (value >= 1_000) return `$${Math.round(value / 1_000)}K`
  return `$${value}`
}

export function TypeBreakdownInner({ groups }: TypeBreakdownProps) {
  const data = groups.map((group) => ({
    name: group.label,
    amount: group.amount,
    count: group.count,
    share: group.share,
  }))

  const summary = groups
    .map((group) => `${group.label}: ${formatCLP(group.amount)} (${group.share}% del total)`)
    .join('. ')

  return (
    <div className="flex h-full flex-col rounded-2xl border border-border bg-card p-5 shadow-card sm:p-6">
      <div className="mb-5 flex items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-foreground">Composición del monto</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">Qué tipo de cobro explica tu recuperación</p>
        </div>
      </div>

      <div className="min-h-[210px] w-full flex-1" role="img" aria-label={`Distribución del monto recuperable. ${summary}`}>
        <ChartContainer config={chartConfig} className="min-h-[210px]">
          <BarChart data={data} layout="vertical" margin={{ top: 0, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid horizontal={false} stroke="hsl(var(--border))" strokeDasharray="3 3" />
            <XAxis
              type="number"
              tickFormatter={compact}
              tick={{ fill: 'hsl(var(--muted-foreground))', fontSize: 11 }}
              axisLine={false}
              tickLine={false}
            />
            <YAxis
              type="category"
              dataKey="name"
              width={132}
              tick={{ fill: 'hsl(var(--muted-foreground))', fontSize: 11 }}
              axisLine={false}
              tickLine={false}
            />
            <ChartTooltip cursor={{ fill: 'hsl(var(--muted) / 0.5)' }} content={<ChartTooltipContent />} />
            <Bar dataKey="amount" isAnimationActive={false} radius={[0, 6, 6, 0]} barSize={18}>
              {data.map((entry, index) => (
                <Cell key={entry.name} fill={COLORS[index % COLORS.length]} />
              ))}
            </Bar>
          </BarChart>
        </ChartContainer>
      </div>

      <div className="mt-4 flex items-center justify-between gap-3 border-t border-border pt-3 text-2xs text-muted-foreground">
        <span>
          {groups.length} categoría{groups.length === 1 ? '' : 's'} · {groups.reduce((sum, group) => sum + group.count, 0)} hallazgos
        </span>
        <span className="font-mono font-medium text-foreground">
          {formatCLP(groups.reduce((sum, group) => sum + group.amount, 0))}
        </span>
      </div>

      {/* Alternativa textual para lectores de pantalla */}
      <table className="sr-only">
        <caption>Distribución del monto recuperable por tipo de cobro</caption>
        <thead>
          <tr>
            <th scope="col">Tipo</th>
            <th scope="col">Hallazgos</th>
            <th scope="col">Monto</th>
            <th scope="col">Participación</th>
          </tr>
        </thead>
        <tbody>
          {groups.map((group) => (
            <tr key={group.type}>
              <td>{group.label}</td>
              <td>{group.count}</td>
              <td>{formatCLP(group.amount)}</td>
              <td>{group.share}%</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
