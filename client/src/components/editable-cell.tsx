import { useState, useEffect } from "react";
import { useMutation } from "@tanstack/react-query";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";

export function EditableCell({ value, field, businessId, onSaved, invalidateKey }: {
  value: string;
  field: string;
  businessId: string;
  onSaved?: () => void;
  invalidateKey?: string[];
}) {
  const [editing, setEditing] = useState(false);
  const [editValue, setEditValue] = useState(value);

  useEffect(() => {
    if (!editing) setEditValue(value);
  }, [value, editing]);
  const { toast } = useToast();

  const saveMutation = useMutation({
    mutationFn: async (newVal: string) => {
      await apiRequest("PATCH", `/api/businesses/${businessId}`, { [field]: newVal });
    },
    onSuccess: () => {
      setEditing(false);
      if (invalidateKey) {
        queryClient.invalidateQueries({ queryKey: invalidateKey });
      }
      if (onSaved) onSaved();
      toast({ title: "Saved" });
    },
    onError: (err: Error) => {
      toast({ title: "Save failed", description: err.message, variant: "destructive" });
    },
  });

  const handleSave = () => {
    if (editValue !== value) {
      saveMutation.mutate(editValue);
    } else {
      setEditing(false);
    }
  };

  if (editing) {
    return (
      <Input
        value={editValue}
        onChange={(e) => setEditValue(e.target.value)}
        onBlur={handleSave}
        onKeyDown={(e) => {
          if (e.key === "Enter") handleSave();
          if (e.key === "Escape") { setEditValue(value); setEditing(false); }
        }}
        className="h-7 text-xs min-w-[80px]"
        autoFocus
        data-testid={`input-edit-${field}-${businessId}`}
      />
    );
  }

  return (
    <span
      className="cursor-pointer hover:bg-muted/50 px-1 py-0.5 rounded text-xs block truncate"
      onClick={() => { setEditValue(value); setEditing(true); }}
      title="Click to edit"
      data-testid={`cell-${field}-${businessId}`}
    >
      {value || "-"}
    </span>
  );
}
