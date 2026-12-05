import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const updateRoute = readFileSync('src/app/api/requests/[id]/route.ts', 'utf8');
const listRoute = readFileSync('src/app/api/requests/route.ts', 'utf8');

describe('request route regression guards', () => {
  it('validates manual signed PDFs as one complete upload', () => {
    expect(updateRoute).toContain('signedFile.size <= 0');
    expect(updateRoute).toContain('signedFile.type !== "application/pdf"');
    expect(updateRoute).toContain('PDFDocument.load(fileData)');
    expect(updateRoute).toContain('current.kind !== "document_signature" || target !== "completed"');
  });

  it('leaves employee (HR) requests to the HR route', () => {
    expect(updateRoute).toContain('WHERE id=$1 AND kind <> ALL($2::text[]) FOR UPDATE');
    expect(updateRoute).toContain('[id, HR_KINDS]');
  });

  it('reserves closed_at for requester-confirmed closure and hides internal counts', () => {
    expect(updateRoute).toContain("closed_at=CASE WHEN status='closed' THEN closed_at ELSE NULL END");
    expect(updateRoute).not.toContain("$1 IN ('closed','rejected')");
    expect(listRoute).toContain("AND e.visibility='shared'");
  });
});
