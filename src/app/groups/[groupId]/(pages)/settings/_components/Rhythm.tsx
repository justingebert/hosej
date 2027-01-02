import { Label } from "@/components/ui/label";

const BY_HAND = "hand";
const RHYTHMS = [
    { days: 7, label: "Weekly" },
    { days: 14, label: "Every 2 weeks" },
    { days: 30, label: "Monthly" },
];

export function rhythmLabel(everyDays: number | null): string {
    if (everyDays === null) return "By hand";
    return RHYTHMS.find(({ days }) => days === everyDays)?.label ?? `Every ${everyDays} days`;
}

/** How often the next one starts by itself. */
export function RhythmSelect({
    id,
    label,
    everyDays,
    onChange,
}: {
    id: string;
    label: string;
    everyDays: number | null;
    onChange: (value: number | null) => void;
}) {
    return (
        <div className="flex items-center justify-between gap-4">
            <Label htmlFor={id}>{label}</Label>
            <select
                id={id}
                value={everyDays ?? BY_HAND}
                onChange={({ target: { value } }) =>
                    onChange(value === BY_HAND ? null : Number(value))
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
    );
}
