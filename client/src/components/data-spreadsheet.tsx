import { useState, useCallback, useRef, useMemo, useEffect, forwardRef, useImperativeHandle } from "react";
import { useMutation } from "@tanstack/react-query";
import { AgGridReact } from "ag-grid-react";
import {
  ModuleRegistry,
  AllCommunityModule,
  type ColDef,
  type CellValueChangedEvent,
  type GridReadyEvent,
  type GridApi,
} from "ag-grid-community";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import type { Business } from "@shared/schema";

ModuleRegistry.registerModules([AllCommunityModule]);

interface DataSpreadsheetProps {
  jobId: string;
  data: Business[];
  customColumns?: string[];
  onDataChange?: () => void;
  leadScoreEnabled?: boolean;
}

function calculateLeadScore(biz: Business): number {
  let score = 0;
  if (biz.website) score += 20;
  if (biz.email) score += 20;
  if (biz.phone) score += 15;
  if (biz.instagram) score += 10;
  if (biz.facebook) score += 10;
  if (biz.linkedin) score += 10;
  if (biz.category) score += 10;
  if (biz.googleVerified) score += 5;
  return score;
}

const debounceTimers: Record<string, ReturnType<typeof setTimeout>> = {};

export interface DataSpreadsheetHandle {
  addRow: () => void;
  deleteSelected: () => void;
  undo: () => void;
  getGridApi: () => GridApi | null;
  exportCsv: () => void;
}

export const DataSpreadsheet = forwardRef<DataSpreadsheetHandle, DataSpreadsheetProps>(function DataSpreadsheet({ jobId, data, customColumns = [], onDataChange, leadScoreEnabled = false }, ref) {
  const gridRef = useRef<AgGridReact>(null);
  const gridApiRef = useRef<GridApi | null>(null);
  const { toast } = useToast();
  const [undoStack, setUndoStack] = useState<Array<{ id: string; field: string; oldValue: any }>>([]);

  const updateMutation = useMutation({
    mutationFn: async ({ id, updates }: { id: string; updates: Record<string, any> }) => {
      await apiRequest("PATCH", `/api/businesses/${id}`, updates);
    },
    onError: (err: Error) => {
      toast({ title: "Save failed", description: err.message, variant: "destructive" });
    },
  });

  const createMutation = useMutation({
    mutationFn: async (rowData: Record<string, any>) => {
      const res = await apiRequest("POST", "/api/businesses/create", { jobId, ...rowData });
      return res.json();
    },
    onSuccess: () => {
      onDataChange?.();
      toast({ title: "Row added" });
    },
    onError: (err: Error) => {
      toast({ title: "Add failed", description: err.message, variant: "destructive" });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (ids: string[]) => {
      if (ids.length === 1) {
        await apiRequest("DELETE", `/api/businesses/${ids[0]}`);
      } else {
        await apiRequest("POST", "/api/businesses/batch-delete", { ids });
      }
    },
    onSuccess: () => {
      onDataChange?.();
      toast({ title: "Row(s) deleted" });
    },
    onError: (err: Error) => {
      toast({ title: "Delete failed", description: err.message, variant: "destructive" });
    },
  });

  const debouncedSave = useCallback((id: string, field: string, value: any) => {
    const key = `${id}_${field}`;
    if (debounceTimers[key]) clearTimeout(debounceTimers[key]);
    debounceTimers[key] = setTimeout(() => {
      const isCustom = customColumns.includes(field);
      if (isCustom) {
        updateMutation.mutate({ id, updates: { customColumnPatch: { [field]: value } } });
      } else {
        updateMutation.mutate({ id, updates: { [field]: value } });
      }
      delete debounceTimers[key];
    }, 500);
  }, [customColumns, updateMutation]);

  const onCellValueChanged = useCallback((event: CellValueChangedEvent) => {
    const { data: rowData, colDef, oldValue, newValue } = event;
    if (oldValue === newValue) return;
    const field = colDef.field!;
    setUndoStack(prev => [...prev, { id: rowData.id, field, oldValue }]);
    debouncedSave(rowData.id, field, newValue);
  }, [debouncedSave]);

  const handleUndo = useCallback(() => {
    if (undoStack.length === 0) return;
    const last = undoStack[undoStack.length - 1];
    setUndoStack(prev => prev.slice(0, -1));
    const api = gridApiRef.current;
    if (api) {
      const rowNode = api.getRowNode(last.id);
      if (rowNode) {
        rowNode.setDataValue(last.field, last.oldValue);
      }
    }
    debouncedSave(last.id, last.field, last.oldValue);
  }, [undoStack, debouncedSave]);

  const addRowAtIndex = useCallback((index: number) => {
    createMutation.mutate({ businessName: "New Business" });
  }, [createMutation]);

  const deleteSelectedRows = useCallback(() => {
    const api = gridApiRef.current;
    if (!api) return;
    const selected = api.getSelectedRows();
    if (selected.length === 0) {
      toast({ title: "No rows selected", variant: "destructive" });
      return;
    }
    const ids = selected.map((r: any) => r.id);
    deleteMutation.mutate(ids);
  }, [deleteMutation, toast]);

  const baseColumns: ColDef[] = useMemo(() => [
    { field: "businessName", headerName: "Business Name", editable: true, minWidth: 180, filter: true, sortable: true, pinned: "left" as const },
    { field: "address", headerName: "Address", editable: true, minWidth: 180, filter: true, sortable: true },
    { field: "city", headerName: "City", editable: true, minWidth: 120, filter: true, sortable: true },
    { field: "state", headerName: "State", editable: true, minWidth: 80, filter: true, sortable: true },
    { field: "zipCode", headerName: "ZIP", editable: true, minWidth: 90, filter: true, sortable: true, sort: "asc" as const, sortIndex: 0 },
    { field: "phone", headerName: "Phone", editable: true, minWidth: 140, filter: true, sortable: true },
    { field: "email", headerName: "Email", editable: true, minWidth: 180, filter: true, sortable: true },
    { field: "website", headerName: "Website", editable: true, minWidth: 180, filter: true, sortable: true },
    { field: "category", headerName: "Category", editable: true, minWidth: 150, filter: true, sortable: true },
    {
      field: "rating",
      headerName: "Rating",
      editable: true,
      minWidth: 90,
      filter: true,
      sortable: true,
      valueParser: (params: any) => {
        const val = parseFloat(params.newValue);
        return isNaN(val) ? null : val;
      },
    },
    {
      field: "reviewCount",
      headerName: "Reviews",
      editable: true,
      minWidth: 90,
      filter: true,
      sortable: true,
      valueParser: (params: any) => {
        const val = parseInt(params.newValue);
        return isNaN(val) ? null : val;
      },
    },
    { field: "contactName", headerName: "Contact Name", editable: true, minWidth: 150, filter: true, sortable: true },
    { field: "instagram", headerName: "Instagram", editable: true, minWidth: 140, filter: true, sortable: true },
    { field: "facebook", headerName: "Facebook", editable: true, minWidth: 140, filter: true, sortable: true },
    { field: "linkedin", headerName: "LinkedIn", editable: true, minWidth: 140, filter: true, sortable: true },
  ], []);

  const CUSTOM_COL_LABELS: Record<string, string> = {
    dateOfLastAudit: "DATE OF LAST AUDIT",
    nameOfCurator: "NAME OF CURATOR",
  };

  const customColDefs: ColDef[] = useMemo(() =>
    customColumns.map(col => ({
      field: col,
      headerName: CUSTOM_COL_LABELS[col] || col,
      editable: true,
      minWidth: 120,
      filter: true,
      sortable: true,
      valueGetter: (params: any) => {
        const cc = params.data?.customColumns as Record<string, string | null> | undefined;
        return cc?.[col] ?? "";
      },
      valueSetter: (params: any) => {
        if (!params.data.customColumns) params.data.customColumns = {};
        params.data.customColumns[col] = params.newValue;
        return true;
      },
    })),
    [customColumns]
  );

  const leadScoreCol: ColDef[] = useMemo(() => {
    if (!leadScoreEnabled) return [];
    return [{
      field: "_leadScore",
      headerName: "Lead Score",
      minWidth: 110,
      editable: false,
      sortable: true,
      filter: true,
      valueGetter: (params: any) => calculateLeadScore(params.data),
      cellRenderer: (params: any) => {
        const score = params.value as number;
        const bg = score >= 70 ? "#dcfce7" : score >= 40 ? "#fef9c3" : "#fee2e2";
        const fg = score >= 70 ? "#166534" : score >= 40 ? "#854d0e" : "#991b1b";
        const el = document.createElement("span");
        el.textContent = String(score);
        el.setAttribute("data-testid", `badge-lead-score-${params.data.id}`);
        Object.assign(el.style, {
          display: "inline-flex", alignItems: "center",
          padding: "2px 8px", borderRadius: "4px",
          fontSize: "12px", fontWeight: "500",
          backgroundColor: bg, color: fg,
        });
        return el;
      },
    }];
  }, [leadScoreEnabled]);

  const columnDefs = useMemo(() => [
    ...baseColumns,
    ...customColDefs,
    ...leadScoreCol,
  ], [baseColumns, customColDefs, leadScoreCol]);

  const rowData = useMemo(() => data.map(biz => ({ ...biz })), [data]);

  const defaultColDef = useMemo(() => ({
    resizable: true,
    sortable: true,
    filter: true,
    editable: true,
    suppressMovable: false,
  }), []);

  const onGridReady = useCallback((params: GridReadyEvent) => {
    gridApiRef.current = params.api;
  }, []);

  useImperativeHandle(ref, () => ({
    addRow: () => addRowAtIndex(0),
    deleteSelected: deleteSelectedRows,
    undo: handleUndo,
    getGridApi: () => gridApiRef.current,
    exportCsv: () => {
      const api = gridApiRef.current;
      if (!api) return;
      const rows: any[] = [];
      api.forEachNodeAfterFilterAndSort((node: any) => {
        if (node.data) rows.push(node.data);
      });
      rows.sort((a, b) => (a.zipCode || "").localeCompare(b.zipCode || ""));

      const exportHeaders = [
        "BUSINESS NAME", "PHONE NUMBER", "TOWN", "EMAIL", "DM NAME",
        "WEBSITE", "INSTAGRAM", "FACEBOOK", "LINKEDIN",
        "ZIP CODE TRACKING", "DATE OF LAST AUDIT", "NAME OF CURATOR",
      ];
      const csvLines = [exportHeaders.join(",")];
      for (const row of rows) {
        const cc = row.customColumns as Record<string, string | null> | undefined;
        const vals = [
          row.businessName || "",
          row.phone || "",
          row.city || "",
          row.email || "",
          row.contactName || "",
          row.website || "",
          row.instagram || "",
          row.facebook || "",
          row.linkedin || "",
          row.zipCode || "",
          cc?.dateOfLastAudit || "",
          cc?.nameOfCurator || "",
        ].map(v => {
          const s = String(v);
          return s.includes(",") || s.includes('"') || s.includes("\n")
            ? `"${s.replace(/"/g, '""')}"` : s;
        });
        csvLines.push(vals.join(","));
      }
      const blob = new Blob([csvLines.join("\n")], { type: "text/csv" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `job-${jobId}-export.csv`;
      a.click();
      URL.revokeObjectURL(url);
    },
  }), [addRowAtIndex, deleteSelectedRows, handleUndo, jobId]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "z") {
        e.preventDefault();
        handleUndo();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [handleUndo]);

  return (
    <div
      className="ag-theme-alpine w-full h-full"
      style={{ minHeight: "300px" }}
      data-testid="data-spreadsheet"
    >
      <style>{`
        .ag-theme-alpine {
          --ag-header-height: 36px;
          --ag-row-height: 32px;
          --ag-font-size: 13px;
        }
        .dark .ag-theme-alpine {
          --ag-background-color: hsl(var(--background));
          --ag-header-background-color: hsl(var(--muted));
          --ag-odd-row-background-color: hsl(var(--muted) / 0.3);
          --ag-row-hover-color: hsl(var(--accent));
          --ag-selected-row-background-color: hsl(var(--accent));
          --ag-range-selection-background-color: hsl(var(--accent) / 0.4);
          --ag-foreground-color: hsl(var(--foreground));
          --ag-header-foreground-color: hsl(var(--foreground));
          --ag-border-color: hsl(var(--border));
        }
      `}</style>
      <AgGridReact
        ref={gridRef}
        rowData={rowData}
        columnDefs={columnDefs}
        defaultColDef={defaultColDef}
        onGridReady={onGridReady}
        onCellValueChanged={onCellValueChanged}
        rowSelection={{ mode: "multiRow", checkboxes: true, headerCheckbox: true }}
        suppressRowClickSelection={true}
        getRowId={(params) => params.data.id}
        animateRows={true}
        enableCellTextSelection={true}
        stopEditingWhenCellsLoseFocus={true}
        undoRedoCellEditing={false}
      />
    </div>
  );
});

export { calculateLeadScore };
export type { DataSpreadsheetProps };
