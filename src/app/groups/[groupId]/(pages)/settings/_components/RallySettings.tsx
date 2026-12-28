import { Label } from "@/components/ui/label";

interface RallySettingsProps {
    everyDays: number | null;
    onEveryDaysChange: (value: number | null) => void;
}

const BY_HAND = "hand";
const RHYTHMS = [
    { days: 7, label: "Weekly" },
    { days: 14, label: "Every 2 weeks" },
    { days: 30, label: "Monthly" },
];

export function rallyRhythm(everyDays: number | null): string {
    if (everyDays === null) return "By hand";
    return RHYTHMS.find(({ days }) => days === everyDays)?.label ?? `Every ${everyDays} days`;
}

export function RallySettings({ everyDays, onEveryDaysChange }: RallySettingsProps) {
    return (
        <div className="space-y-1">
            <div className="flex items-center justify-between gap-4">
                <Label htmlFor="everyDays">New Rally</Label>
                <select
                    id="everyDays"
                    value={everyDays ?? BY_HAND}
                    onChange={({ target: { value } }) =>
                        onEveryDaysChange(value === BY_HAND ? null : Number(value))
                    }
                    className="h-9 rounded-md border border-input bg-background px-3 text-sm"
                >
                    {RHYTHMS.map(({ days, label }) => (
                        <option key={days} value={days}>
                            {label}
                        </option>
                    ))}
                    <option value={BY_HAND}>By hand</option>
                </select>
            </div>
            <p className="text-xs text-muted-foreground">
                How often the next Rally starts by itself.
            </p>
        </div>
    );
}
