import React, { useMemo, useState } from 'react';
import {
  Calendar,
  Eye,
  FileSpreadsheet,
  FilterX,
  Printer,
  Search,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import {
  getScopedAdvances,
  getScopedAttendance,
  getScopedEmployees,
  getScopedProjects,
  getScopedTowers,
} from '../utils/authAccess';
import { formatINR } from '../utils/payroll';
import {
  type PaymentStatementGranularity,
  buildEmployeePaymentStatement,
  buildPaymentStatementsCsv,
} from '../utils/paymentStatements';

interface PaymentStatementsPanelProps {
  onOpenIndividualDetails?: (employeeId: string, start?: string, end?: string) => void;
}

const GRANULARITY_TABS: Array<{
  id: PaymentStatementGranularity;
  label: string;
  hint: string;
}> = [
  { id: 'daily', label: 'Date-wise (Daily)', hint: 'Each working & payment day per employee' },
  { id: 'weekly', label: 'Week-wise', hint: 'Sunday-to-Saturday weekly pay cycles' },
  { id: 'monthly', label: 'Month-wise', hint: 'Calendar month wages, advances & balances' },
  { id: 'yearly', label: 'Year-wise', hint: 'Annual cumulative wages & disbursement summary' },
];

export function PaymentStatementsPanel({ onOpenIndividualDetails }: PaymentStatementsPanelProps) {
  const {
    session,
    companyProfile,
    projects: rawProjects,
    towers: rawTowers,
    employees: rawEmployees,
    attendance: rawAttendance,
    advances: rawAdvances,
    settlements,
  } = useStore();

  const projects = useMemo(
    () => getScopedProjects(session, rawProjects, rawTowers),
    [session, rawProjects, rawTowers]
  );
  const towers = useMemo(() => getScopedTowers(session, rawTowers), [session, rawTowers]);
  const employees = useMemo(
    () => getScopedEmployees(session, rawEmployees),
    [session, rawEmployees]
  );
  const attendance = useMemo(
    () => getScopedAttendance(session, rawAttendance, rawEmployees),
    [session, rawAttendance, rawEmployees]
  );
  const advances = useMemo(
    () => getScopedAdvances(session, rawAdvances, rawEmployees),
    [session, rawAdvances, rawEmployees]
  );

  const [granularity, setGranularity] = useState<PaymentStatementGranularity>('monthly');
  const [employeeId, setEmployeeId] = useState<string>('all');
  const [projectId, setProjectId] = useState<string>('all');
  const [towerId, setTowerId] = useState<string>('all');
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [search, setSearch] = useState<string>('');

  const companyName = companyProfile?.companyName || 'AVY INFRA';

  const filteredTowers = useMemo(
    () =>
      projectId === 'all' ? towers : towers.filter((t) => t.projectId === projectId),
    [towers, projectId]
  );

  const statement = useMemo(
    () =>
      buildEmployeePaymentStatement({
        employees,
        attendance,
        advances,
        settlements,
        granularity,
        employeeId,
        projectId,
        towerId,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
        search,
      }),
    [
      employees,
      attendance,
      advances,
      settlements,
      granularity,
      employeeId,
      projectId,
      towerId,
      startDate,
      endDate,
      search,
    ]
  );

  const activeHint = GRANULARITY_TABS.find((t) => t.id === granularity)?.hint || '';

  const handleExportCsv = () => {
    const csv = buildPaymentStatementsCsv(statement.rows);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `AVY_INFRA_Payment_Statement_${granularity}_${new Date()
      .toISOString()
      .slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1200);
  };

  const resetFilters = () => {
    setEmployeeId('all');
    setProjectId('all');
    setTowerId('all');
    setStartDate('');
    setEndDate('');
    setSearch('');
  };

  return (
    <div className="space-y-4" data-testid="payment-statements-panel">
      {/* Header + Granularity Tabs */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <Calendar className="w-4 h-4 text-orange-700" aria-hidden="true" />
              <span>Employee Payment Statements ({companyName})</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">{activeHint}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              role="tablist"
              aria-label="Statement period granularity"
              className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 border border-slate-200 rounded-md"
            >
              {GRANULARITY_TABS.map((tab) => {
                const active = granularity === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    data-testid={`statement-granularity-${tab.id}`}
                    onClick={() => setGranularity(tab.id)}
                    className={`px-3 py-1.5 min-h-[36px] text-xs font-semibold rounded transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-700 hover:text-slate-900 hover:bg-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              data-testid="statement-export-csv-btn"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[38px] text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[38px] text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Print</span>
            </button>
          </div>
        </div>

        {/* Filters */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 pt-3 border-t border-slate-100">
          <div>
            <label htmlFor="stmt-search" className="block text-[11px] font-medium text-slate-600 mb-1">
              Search Employee
            </label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" aria-hidden="true" />
              <input
                id="stmt-search"
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Name, ID, role..."
                className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div>
            <label htmlFor="stmt-emp" className="block text-[11px] font-medium text-slate-600 mb-1">
              Employee
            </label>
            <select
              id="stmt-emp"
              value={employeeId}
              onChange={(e) => setEmployeeId(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
            >
              <option value="all">All Employees ({employees.length})</option>
              {employees.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.empCode} · {emp.fullName}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="stmt-proj" className="block text-[11px] font-medium text-slate-600 mb-1">
              Project
            </label>
            <select
              id="stmt-proj"
              value={projectId}
              onChange={(e) => {
                setProjectId(e.target.value);
                setTowerId('all');
              }}
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
            >
              <option value="all">All Projects</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="stmt-tower" className="block text-[11px] font-medium text-slate-600 mb-1">
              Tower
            </label>
            <select
              id="stmt-tower"
              value={towerId}
              onChange={(e) => setTowerId(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
            >
              <option value="all">All Towers</option>
              {filteredTowers.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="stmt-from" className="block text-[11px] font-medium text-slate-600 mb-1">
              From Date
            </label>
            <input
              id="stmt-from"
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
            />
          </div>

          <div className="flex items-end gap-1.5">
            <div className="flex-1 min-w-0">
              <label htmlFor="stmt-to" className="block text-[11px] font-medium text-slate-600 mb-1">
                To Date
              </label>
              <input
                id="stmt-to"
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
              />
            </div>
            {(employeeId !== 'all' ||
              projectId !== 'all' ||
              towerId !== 'all' ||
              startDate ||
              endDate ||
              search) && (
              <button
                type="button"
                onClick={resetFilters}
                aria-label="Reset statement filters"
                title="Reset filters"
                className="p-2 text-slate-600 bg-slate-100 border border-slate-300 rounded-md hover:bg-slate-200 shrink-0"
              >
                <FilterX className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Totals KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="bg-white border border-slate-200 rounded-lg p-3.5">
          <div className="text-[11px] font-medium text-slate-500">Statement Lines</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900">
            {statement.totals.rowCount}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-3.5">
          <div className="text-[11px] font-medium text-slate-500">Days / OT Hrs</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900">
            {statement.totals.daysWorked}d / {statement.totals.overtimeHours}h
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-3.5">
          <div className="text-[11px] font-medium text-slate-500">Total Wages + OT</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900">
            {formatINR(statement.totals.totalEarned)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-3.5">
          <div className="text-[11px] font-medium text-slate-500">Total Advances</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-amber-800">
            {formatINR(statement.totals.totalAdvances)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-3.5">
          <div className="text-[11px] font-medium text-slate-500">Settled Paid</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-sky-800">
            {formatINR(statement.totals.totalSettled)}
          </div>
        </div>
        <div className="bg-orange-50 border border-orange-200 rounded-lg p-3.5">
          <div className="text-[11px] font-semibold text-orange-900">Net Balance Payable</div>
          <div
            className={`mt-1 text-lg font-bold font-mono tabular-nums ${
              statement.totals.netPayable >= 0 ? 'text-emerald-800' : 'text-red-700'
            }`}
          >
            {formatINR(statement.totals.netPayable)}
          </div>
        </div>
      </div>

      {/* Statement Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                <th className="py-2.5 px-3 whitespace-nowrap">Period</th>
                <th className="py-2.5 px-3">Employee</th>
                <th className="py-2.5 px-2.5">Site / Tower</th>
                <th className="py-2.5 px-2 text-right whitespace-nowrap">Days / OT</th>
                <th className="py-2.5 px-2 text-right whitespace-nowrap">Earned</th>
                <th className="py-2.5 px-2 text-right whitespace-nowrap">Daily Food</th>
                <th className="py-2.5 px-2 text-right whitespace-nowrap">Weekly Food</th>
                <th className="py-2.5 px-2 text-right whitespace-nowrap">Cash / Custom</th>
                <th className="py-2.5 px-2 text-right whitespace-nowrap">Settled</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap bg-orange-50/70 text-orange-950">
                  Net Balance
                </th>
                {onOpenIndividualDetails && <th className="py-2.5 px-2 text-right">Details</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {statement.rows.length === 0 ? (
                <tr>
                  <td
                    colSpan={onOpenIndividualDetails ? 11 : 10}
                    className="py-10 text-center text-sm text-slate-500"
                  >
                    No payment or attendance activity matches the selected period filters.
                  </td>
                </tr>
              ) : (
                statement.rows.map((row) => (
                  <tr
                    key={`${row.periodKey}_${row.employeeId}`}
                    className="hover:bg-slate-50/70 transition-colors"
                  >
                    <td className="py-2.5 px-3 font-mono font-semibold text-slate-800 whitespace-nowrap">
                      <div>{row.periodLabel}</div>
                      {granularity !== 'daily' && (
                        <div className="text-[10px] font-normal text-slate-500">
                          {row.start} to {row.end}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="font-semibold text-slate-900">{row.employeeName}</div>
                      <div className="text-[11px] font-mono text-slate-500">
                        {row.empCode} · {row.employeeRole}
                      </div>
                    </td>
                    <td className="py-2.5 px-2.5 text-slate-600">
                      <div className="truncate max-w-[160px]">{row.projectName || '—'}</div>
                      <div className="text-[11px] text-slate-500 truncate max-w-[160px]">
                        {row.towerName || ''}
                      </div>
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {row.daysWorked}d · {row.overtimeHours}h
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                      {formatINR(row.totalEarned)}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {formatINR(row.dailyFoodAdvance)}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {formatINR(row.weeklyFoodAdvance)}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {formatINR(row.cashAndCustomAdvance)}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums text-sky-800 whitespace-nowrap">
                      {formatINR(row.totalSettled)}
                    </td>
                    <td
                      className={`py-2.5 px-3 text-right font-mono tabular-nums font-bold whitespace-nowrap bg-orange-50/40 ${
                        row.netPayable >= 0 ? 'text-emerald-800' : 'text-red-700'
                      }`}
                    >
                      {formatINR(row.netPayable)}
                    </td>
                    {onOpenIndividualDetails && (
                      <td className="py-2.5 px-2 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() =>
                            onOpenIndividualDetails(row.employeeId, row.start, row.end)
                          }
                          aria-label={`View payment ledger for ${row.employeeName} (${row.periodLabel})`}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-orange-800 bg-orange-50 border border-orange-200 rounded hover:bg-orange-100"
                        >
                          <Eye className="w-3 h-3" aria-hidden="true" />
                          <span>Ledger</span>
                        </button>
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
