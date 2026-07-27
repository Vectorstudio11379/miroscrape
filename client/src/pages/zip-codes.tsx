import { useState, useMemo } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient, getQueryFn } from "@/lib/queryClient";
import { Hash, Copy, Plus, Trash2, Search, CheckSquare, Square, MapPin } from "lucide-react";
import { useLocation } from "wouter";
import type { ZipCode } from "@shared/schema";

const US_STATES = [
  { value: "AL", label: "Alabama" }, { value: "AK", label: "Alaska" }, { value: "AZ", label: "Arizona" },
  { value: "AR", label: "Arkansas" }, { value: "CA", label: "California" }, { value: "CO", label: "Colorado" },
  { value: "CT", label: "Connecticut" }, { value: "DE", label: "Delaware" }, { value: "DC", label: "District of Columbia" },
  { value: "FL", label: "Florida" }, { value: "GA", label: "Georgia" }, { value: "HI", label: "Hawaii" },
  { value: "ID", label: "Idaho" }, { value: "IL", label: "Illinois" }, { value: "IN", label: "Indiana" },
  { value: "IA", label: "Iowa" }, { value: "KS", label: "Kansas" }, { value: "KY", label: "Kentucky" },
  { value: "LA", label: "Louisiana" }, { value: "ME", label: "Maine" }, { value: "MD", label: "Maryland" },
  { value: "MA", label: "Massachusetts" }, { value: "MI", label: "Michigan" }, { value: "MN", label: "Minnesota" },
  { value: "MS", label: "Mississippi" }, { value: "MO", label: "Missouri" }, { value: "MT", label: "Montana" },
  { value: "NE", label: "Nebraska" }, { value: "NV", label: "Nevada" }, { value: "NH", label: "New Hampshire" },
  { value: "NJ", label: "New Jersey" }, { value: "NM", label: "New Mexico" }, { value: "NY", label: "New York" },
  { value: "NC", label: "North Carolina" }, { value: "ND", label: "North Dakota" }, { value: "OH", label: "Ohio" },
  { value: "OK", label: "Oklahoma" }, { value: "OR", label: "Oregon" }, { value: "PA", label: "Pennsylvania" },
  { value: "RI", label: "Rhode Island" }, { value: "SC", label: "South Carolina" }, { value: "SD", label: "South Dakota" },
  { value: "TN", label: "Tennessee" }, { value: "TX", label: "Texas" }, { value: "UT", label: "Utah" },
  { value: "VT", label: "Vermont" }, { value: "VA", label: "Virginia" }, { value: "WA", label: "Washington" },
  { value: "WV", label: "West Virginia" }, { value: "WI", label: "Wisconsin" }, { value: "WY", label: "Wyoming" },
];

export default function ZipCodesPage() {
  const [selectedState, setSelectedState] = useState("");
  const [searchFilter, setSearchFilter] = useState("");
  const [selectedZips, setSelectedZips] = useState<Set<string>>(new Set());
  const [, setLocation] = useLocation();
  const { toast } = useToast();

  const { data: user } = useQuery<{ role: string }>({
    queryKey: ["/api/auth/user"],
    queryFn: getQueryFn({ on401: "returnNull" }),
  });

  const isAdmin = user?.role === "admin";

  const { data: stateCounts } = useQuery<{ state: string; count: number }[]>({
    queryKey: ["/api/zip-codes/states"],
  });

  const { data: zips, isLoading: zipsLoading } = useQuery<ZipCode[]>({
    queryKey: [`/api/zip-codes?state=${selectedState}`],
    enabled: !!selectedState,
  });

  const deleteZipMutation = useMutation({
    mutationFn: async (id: string) => {
      await apiRequest("DELETE", `/api/zip-codes/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/zip-codes?state=${selectedState}`] });
      queryClient.invalidateQueries({ queryKey: ["/api/zip-codes/states"] });
      toast({ title: "ZIP code deleted" });
    },
  });

  const filteredZips = useMemo(() => {
    if (!zips) return [];
    if (!searchFilter) return zips;
    const q = searchFilter.toLowerCase();
    return zips.filter(z =>
      z.zip.includes(q) ||
      z.city?.toLowerCase().includes(q) ||
      z.county?.toLowerCase().includes(q)
    );
  }, [zips, searchFilter]);

  const allSelected = filteredZips.length > 0 && filteredZips.every(z => selectedZips.has(z.zip));

  const toggleAll = () => {
    if (allSelected) {
      setSelectedZips(new Set());
    } else {
      setSelectedZips(new Set(filteredZips.map(z => z.zip)));
    }
  };

  const toggleZip = (zip: string) => {
    const next = new Set(selectedZips);
    if (next.has(zip)) next.delete(zip);
    else next.add(zip);
    setSelectedZips(next);
  };

  const handleCopy = () => {
    const sorted = Array.from(selectedZips).sort();
    navigator.clipboard.writeText(sorted.join("\n"));
    toast({ title: "Copied", description: `${sorted.length} ZIP codes copied to clipboard` });
  };

  const handleAddToJob = () => {
    const sorted = Array.from(selectedZips).sort();
    const params = new URLSearchParams();
    params.set("zips", sorted.join(","));
    if (selectedState) params.set("state", selectedState);
    setLocation(`/scrape-jobs?${params.toString()}`);
  };

  const stateLabel = US_STATES.find(s => s.value === selectedState)?.label || selectedState;
  const stateCount = stateCounts?.find(s => s.state === selectedState)?.count || 0;

  return (
    <div className="p-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold" data-testid="text-zip-codes-title">ZIP Codes</h1>
        <p className="text-muted-foreground">Browse and select ZIP codes by state for scrape jobs</p>
      </div>

      <div className="flex items-center gap-4 flex-wrap">
        <div className="w-[280px]">
          <Select value={selectedState} onValueChange={(val) => { setSelectedState(val); setSelectedZips(new Set()); setSearchFilter(""); }} data-testid="select-state">
            <SelectTrigger data-testid="input-select-state">
              <SelectValue placeholder="Select a state" />
            </SelectTrigger>
            <SelectContent>
              {US_STATES.map(st => {
                const count = stateCounts?.find(s => s.state === st.value)?.count || 0;
                return (
                  <SelectItem key={st.value} value={st.value} data-testid={`option-state-${st.value}`}>
                    {st.label} ({count})
                  </SelectItem>
                );
              })}
            </SelectContent>
          </Select>
        </div>

        {selectedState && (
          <>
            <Badge variant="secondary" className="text-sm" data-testid="text-zip-count">
              <Hash className="w-3.5 h-3.5 mr-1" />
              {stateCount} ZIPs in {stateLabel}
            </Badge>
            {selectedZips.size > 0 && (
              <Badge variant="outline" className="text-sm" data-testid="text-selected-count">
                {selectedZips.size} selected
              </Badge>
            )}
          </>
        )}
      </div>

      {selectedState && (
        <>
          <div className="flex items-center gap-3 flex-wrap">
            <div className="relative flex-1 max-w-xs">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input
                placeholder="Search ZIP, city, or county..."
                value={searchFilter}
                onChange={e => setSearchFilter(e.target.value)}
                className="pl-9"
                data-testid="input-search-zip"
              />
            </div>
            <Button variant="outline" size="sm" onClick={toggleAll} data-testid="button-select-all">
              {allSelected ? <Square className="w-4 h-4 mr-2" /> : <CheckSquare className="w-4 h-4 mr-2" />}
              {allSelected ? "Deselect All" : "Select All"}
            </Button>
            <Button variant="outline" size="sm" onClick={handleCopy} disabled={selectedZips.size === 0} data-testid="button-copy-zips">
              <Copy className="w-4 h-4 mr-2" />
              Copy Selected
            </Button>
            <Button size="sm" onClick={handleAddToJob} disabled={selectedZips.size === 0} data-testid="button-add-to-job">
              <MapPin className="w-4 h-4 mr-2" />
              Add to New Scrape Job
            </Button>
          </div>

          <Card>
            <CardContent className="p-0">
              {zipsLoading ? (
                <div className="p-6 space-y-2">
                  {Array.from({ length: 10 }).map((_, i) => <Skeleton key={i} className="h-8 w-full" />)}
                </div>
              ) : filteredZips.length === 0 ? (
                <div className="p-12 text-center text-muted-foreground">
                  {searchFilter ? "No ZIP codes match your search" : "No ZIP codes found for this state"}
                </div>
              ) : (
                <div className="max-h-[600px] overflow-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-[50px]">
                          <Checkbox
                            checked={allSelected}
                            onCheckedChange={toggleAll}
                            data-testid="checkbox-select-all"
                          />
                        </TableHead>
                        <TableHead className="font-mono">ZIP Code</TableHead>
                        <TableHead>City</TableHead>
                        <TableHead>County</TableHead>
                        {isAdmin && <TableHead className="w-[60px]"></TableHead>}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredZips.map(z => (
                        <TableRow key={z.id} data-testid={`row-zip-${z.zip}`}>
                          <TableCell>
                            <Checkbox
                              checked={selectedZips.has(z.zip)}
                              onCheckedChange={() => toggleZip(z.zip)}
                              data-testid={`checkbox-zip-${z.zip}`}
                            />
                          </TableCell>
                          <TableCell className="font-mono font-medium" data-testid={`text-zip-${z.zip}`}>{z.zip}</TableCell>
                          <TableCell data-testid={`text-city-${z.zip}`}>{z.city || "—"}</TableCell>
                          <TableCell data-testid={`text-county-${z.zip}`}>{z.county || "—"}</TableCell>
                          {isAdmin && (
                            <TableCell>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-7 w-7"
                                onClick={() => deleteZipMutation.mutate(z.id)}
                                data-testid={`button-delete-zip-${z.zip}`}
                              >
                                <Trash2 className="w-3.5 h-3.5 text-destructive" />
                              </Button>
                            </TableCell>
                          )}
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}

      {!selectedState && (
        <Card>
          <CardContent className="p-12 text-center">
            <Hash className="w-12 h-12 text-muted-foreground mx-auto mb-3 opacity-40" />
            <p className="text-muted-foreground">Select a state to browse ZIP codes</p>
            <p className="text-sm text-muted-foreground mt-1">
              {stateCounts ? `${stateCounts.reduce((s, c) => s + c.count, 0).toLocaleString()} ZIP codes across ${stateCounts.length} states` : "Loading..."}
            </p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
