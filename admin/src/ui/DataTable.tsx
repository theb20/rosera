import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, Download } from 'lucide-react'
import Button from './Button'
import EmptyState from './EmptyState'
import Input from './Input'
import { FOCUS, TD, TH } from './tokens'

export interface DataTableColumn<Row> {
  id: string
  header: string
  cell: (row: Row) => ReactNode
  sortValue?: (row: Row) => string | number | Date | null
  csvValue?: (row: Row) => string | number | null
}

export interface DataTableAction<Row> {
  label: string
  run: (rows: Row[]) => void | Promise<void>
}

export function buildCSV(headers: string[], rows: Array<Array<string | number | null | undefined>>): string {
  const cell = (value: string | number | null | undefined) => {
    let text = String(value ?? '')
    if (/^[\s]*[=+\-@]/.test(text)) text = `'${text}`
    return `"${text.replaceAll('"', '""')}"`
  }
  return `\uFEFF${[headers, ...rows].map((row) => row.map(cell).join(';')).join('\r\n')}`
}

function downloadCSV(filename: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function compareValues(left: string | number | Date | null, right: string | number | Date | null): number {
  if (left === null || right === null) return left === right ? 0 : left === null ? -1 : 1
  const a = left instanceof Date ? left.getTime() : left
  const b = right instanceof Date ? right.getTime() : right
  if (typeof a === 'number' && typeof b === 'number') return a - b
  return String(a).localeCompare(String(b), 'fr', { sensitivity: 'base', numeric: true })
}

export default function DataTable<Row>({
  caption,
  columns,
  rows,
  getRowId,
  searchText,
  searchLabel = 'Filtrer les résultats',
  pageSize = 25,
  selectable = false,
  actions = [],
  exportFilename,
  emptyTitle = 'Aucun résultat',
  emptyDescription,
}: {
  caption: string
  columns: DataTableColumn<Row>[]
  rows: Row[]
  getRowId: (row: Row) => string
  searchText?: (row: Row) => string
  searchLabel?: string
  pageSize?: number
  selectable?: boolean
  actions?: DataTableAction<Row>[]
  exportFilename?: string
  emptyTitle?: string
  emptyDescription?: ReactNode
}) {
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(0)
  const [sort, setSort] = useState<{ id: string; direction: 1 | -1 }>()
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const [runningAction, setRunningAction] = useState('')
  const [actionError, setActionError] = useState('')

  const filtered = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase('fr')
    const result = needle && searchText
      ? rows.filter((row) => searchText(row).toLocaleLowerCase('fr').includes(needle))
      : [...rows]
    if (!sort) return result
    const column = columns.find((item) => item.id === sort.id)
    if (!column?.sortValue) return result
    return result.sort((left, right) =>
      compareValues(column.sortValue?.(left) ?? null, column.sortValue?.(right) ?? null) * sort.direction,
    )
  }, [columns, query, rows, searchText, sort])

  useEffect(() => setPage(0), [query])

  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize))
  const safePage = Math.min(page, pageCount - 1)
  const visible = filtered.slice(safePage * pageSize, (safePage + 1) * pageSize)
  const visibleIds = visible.map(getRowId)
  const allVisibleSelected = visibleIds.length > 0 && visibleIds.every((id) => selected.has(id))
  const someVisibleSelected = visibleIds.some((id) => selected.has(id))
  const selectedRows = rows.filter((row) => selected.has(getRowId(row)))

  const toggleOne = (id: string) => {
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const togglePage = () => {
    setSelected((current) => {
      const next = new Set(current)
      if (allVisibleSelected) visibleIds.forEach((id) => next.delete(id))
      else visibleIds.forEach((id) => next.add(id))
      return next
    })
  }

  const runAction = async (action: DataTableAction<Row>) => {
    setRunningAction(action.label)
    setActionError('')
    try {
      await action.run(selectedRows)
      setSelected(new Set())
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : 'L’action groupée a échoué.')
    } finally {
      setRunningAction('')
    }
  }

  const exportFiltered = () => {
    if (!exportFilename) return
    const csvRows = filtered.map((row) =>
      columns.map((column) => column.csvValue?.(row) ?? ''),
    )
    downloadCSV(exportFilename, buildCSV(columns.map((column) => column.header), csvRows))
  }

  const start = filtered.length === 0 ? 0 : safePage * pageSize + 1
  const end = Math.min((safePage + 1) * pageSize, filtered.length)

  return (
    <section className="overflow-hidden rounded-2xl border border-filet bg-surface shadow-[var(--rosera-shadow-card)]">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-filet px-4 py-4">
        {searchText ? (
          <div className="w-full max-w-sm">
            <Input label={searchLabel} type="search" value={query} onChange={(event) => setQuery(event.target.value)} />
          </div>
        ) : <h2 className="text-sm font-semibold text-encre">{caption}</h2>}
        {exportFilename && (
          <Button variant="secondary" size="sm" icon={<Download size={15} aria-hidden="true" />} onClick={exportFiltered}>
            Exporter CSV
          </Button>
        )}
      </div>

      {selectable && (
        <div className="flex flex-wrap items-center gap-2 border-b border-filet px-4 py-3">
          <span className="mr-2 text-xs text-ardoise" aria-live="polite">
            {selected.size} sélectionné{selected.size === 1 ? '' : 's'}
          </span>
          {actions.map((action) => (
            <Button
              key={action.label}
              variant="secondary"
              size="sm"
              disabled={selected.size === 0 || Boolean(runningAction)}
              loading={runningAction === action.label}
              onClick={() => void runAction(action)}
            >
              {action.label}
            </Button>
          ))}
          {selected.size > 0 && (
            <button type="button" className={`${FOCUS} ml-auto text-xs text-ardoise underline`} onClick={() => setSelected(new Set())}>
              Effacer la sélection
            </button>
          )}
        </div>
      )}
      {actionError && <p role="alert" className="border-b border-filet px-4 py-3 text-sm text-status-danger-text">{actionError}</p>}

      {filtered.length === 0 ? (
        <EmptyState title={emptyTitle} description={emptyDescription} />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse">
            <caption className="sr-only">{caption}</caption>
            <thead>
              <tr className="border-b border-filet">
                {selectable && (
                  <th scope="col" className={`${TH} w-12`}>
                    <input
                      type="checkbox"
                      checked={allVisibleSelected}
                      ref={(element) => {
                        if (element) element.indeterminate = someVisibleSelected && !allVisibleSelected
                      }}
                      onChange={togglePage}
                      aria-label="Sélectionner toutes les lignes de cette page"
                    />
                  </th>
                )}
                {columns.map((column) => {
                  const sorted = sort?.id === column.id
                  const ariaSort = sorted ? (sort.direction === 1 ? 'ascending' : 'descending') : 'none'
                  return (
                    <th key={column.id} scope="col" aria-sort={column.sortValue ? ariaSort : undefined} className={TH}>
                      {column.sortValue ? (
                        <button
                          type="button"
                          className={`${FOCUS} inline-flex items-center gap-1 rounded text-left`}
                          onClick={() => setSort((current) => ({
                            id: column.id,
                            direction: current?.id === column.id && current.direction === 1 ? -1 : 1,
                          }))}
                        >
                          {column.header}
                          {sorted && (sort.direction === 1 ? <ArrowUp size={13} aria-hidden="true" /> : <ArrowDown size={13} aria-hidden="true" />)}
                        </button>
                      ) : column.header}
                    </th>
                  )
                })}
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => {
                const id = getRowId(row)
                return (
                  <tr key={id} className="border-b border-filet-clair last:border-0 hover:bg-surface-muted">
                    {selectable && (
                      <td className={TD}>
                        <input type="checkbox" checked={selected.has(id)} onChange={() => toggleOne(id)} aria-label={`Sélectionner la ligne ${id}`} />
                      </td>
                    )}
                    {columns.map((column) => <td key={column.id} className={TD}>{column.cell(row)}</td>)}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      <footer className="flex items-center justify-between gap-3 border-t border-filet px-4 py-3">
        <span className="text-xs text-ardoise">Affichage {start}–{end} sur {filtered.length}</span>
        <div className="flex gap-2">
          <Button variant="secondary" size="sm" disabled={safePage === 0} onClick={() => setPage((value) => Math.max(0, value - 1))}>Précédent</Button>
          <Button variant="secondary" size="sm" disabled={safePage >= pageCount - 1} onClick={() => setPage((value) => Math.min(pageCount - 1, value + 1))}>Suivant</Button>
        </div>
      </footer>
    </section>
  )
}
