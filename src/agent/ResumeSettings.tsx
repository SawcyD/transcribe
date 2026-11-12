import { useEffect, useState } from "react";
import { Button } from "../components/common/Button";
import { ContentDialog } from "../components/fluent/ContentDialog";
import { SettingsRow } from "../components/fluent/SettingsRow";
import { native } from "../lib/native";

/** Save, replace or remove the résumé Flow's job coach works from (resume.rs). */
export function ResumeSettings() {
  const [resume, setResume] = useState<string | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => void native.resumeRead().then(setResume), []);

  const run = async (action: () => Promise<void>) => {
    try {
      await action();
      setResume(await native.resumeRead());
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  const words = resume ? resume.trim().split(/\s+/).length : 0;
  return (
    <>
      <SettingsRow
        label="Résumé"
        description={error ?? 'Paste it once as text. Then paste a job posting into Flow\'s message box and say "Help me apply to this job". Flow matches it to your experience and puts the breakdown and draft bullets in the notepad.'}
        action={
          <span className="voice-picker">
            <span className="settings-row__value">{resume ? `Saved · ${words} words` : "Not saved"}</span>
            <Button variant="secondary" onClick={() => setDraft(resume ?? "")}>
              {resume ? "Replace" : "Add résumé"}
            </Button>
            {resume && (
              <Button variant="secondary" onClick={() => setConfirmRemove(true)}>
                Remove
              </Button>
            )}
          </span>
        }
      />
      <ContentDialog
        open={draft !== null}
        title={resume ? "Replace your résumé" : "Add your résumé"}
        primaryText="Save"
        primaryDisabled={!draft?.trim()}
        onPrimary={() => void run(() => native.resumeSave(draft ?? "")).then(() => setDraft(null))}
        onClose={() => setDraft(null)}
      >
        <p>Paste it as plain text. It's saved on this PC. Flow's voice service (Deepgram) only sees it when Flow reads it for job help, and it's kept out of web searches.</p>
        <textarea className="settings-input resume-input" aria-label="Résumé text" spellCheck={false} value={draft ?? ""} onChange={(event) => setDraft(event.target.value)} />
      </ContentDialog>
      <ContentDialog
        open={confirmRemove}
        title="Remove your résumé?"
        primaryText="Remove"
        destructive
        onPrimary={() => void run(native.resumeRemove).then(() => setConfirmRemove(false))}
        onClose={() => setConfirmRemove(false)}
      >
        <p>Flow will stop using it. Facts it remembered in flow.md stay until you edit that file.</p>
      </ContentDialog>
    </>
  );
}
