"use client";

import { Camera, HelpCircle, Music } from "lucide-react";
import { Accordion } from "@/components/ui/accordion";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { FeatureSettingsAccordionSimple } from "@/app/groups/[groupId]/(pages)/settings/_components/FeatureSettingsAccordionSimple";
import { JukeboxSettings } from "@/app/groups/[groupId]/(pages)/settings/_components/JukeboxSettings";
import { QuestionSettings } from "@/app/groups/[groupId]/(pages)/settings/_components/QuestionSettings";
import {
    RallySettings,
    rallyRhythm,
} from "@/app/groups/[groupId]/(pages)/settings/_components/RallySettings";
import type { GroupDTO } from "@/types/models/group";

export function GroupFeatureSettingsCard({
    groupId,
    features,
    onQuestionCountChange,
    onRallyEveryDaysChange,
    onJukeboxConcurrentChange,
    onJukeboxActivationDaysChange,
}: {
    groupId: string;
    features: GroupDTO["features"];
    onQuestionCountChange: (value: number) => void;
    onRallyEveryDaysChange: (value: number | null) => void;
    onJukeboxConcurrentChange: (value: string[]) => void;
    onJukeboxActivationDaysChange: (value: number[]) => void;
}) {
    const { questions, rallies, jukebox } = features;

    const questionSummary = `${questions.settings.questionCount}/day`;
    const rallySummary = rallyRhythm(rallies.settings.everyDays);
    const jukeboxSummary = buildJukeboxSummary(
        jukebox.settings.concurrent.length,
        jukebox.settings.activationDays.length
    );

    return (
        <Card>
            <CardHeader>
                <CardTitle>Feature Settings</CardTitle>
            </CardHeader>
            <CardContent>
                <Accordion type="single" collapsible className="w-full">
                    <FeatureSettingsAccordionSimple
                        featureName="Questions"
                        featureKey="questions"
                        icon={HelpCircle}
                        summary={questionSummary}
                    >
                        <QuestionSettings
                            groupId={groupId}
                            questionCount={questions.settings.questionCount}
                            lastQuestionDate={questions.settings.lastQuestionDate}
                            onQuestionCountChange={onQuestionCountChange}
                        />
                    </FeatureSettingsAccordionSimple>

                    <FeatureSettingsAccordionSimple
                        featureName="Rallies"
                        featureKey="rallies"
                        icon={Camera}
                        summary={rallySummary}
                    >
                        <RallySettings
                            everyDays={rallies.settings.everyDays}
                            onEveryDaysChange={onRallyEveryDaysChange}
                        />
                    </FeatureSettingsAccordionSimple>

                    <FeatureSettingsAccordionSimple
                        featureName="Jukebox"
                        featureKey="jukebox"
                        icon={Music}
                        summary={jukeboxSummary}
                    >
                        <JukeboxSettings
                            concurrent={jukebox.settings.concurrent}
                            activationDays={jukebox.settings.activationDays}
                            onConcurrentChange={onJukeboxConcurrentChange}
                            onActivationDaysChange={onJukeboxActivationDaysChange}
                        />
                    </FeatureSettingsAccordionSimple>
                </Accordion>
            </CardContent>
        </Card>
    );
}

function buildJukeboxSummary(concurrentCount: number, activationDayCount: number): string {
    const themeLabel = concurrentCount === 1 ? "theme" : "themes";
    const dayLabel = activationDayCount === 1 ? "day" : "days";
    return `${concurrentCount} ${themeLabel} • ${activationDayCount} ${dayLabel}/mo`;
}
