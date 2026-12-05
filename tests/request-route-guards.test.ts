import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const updateRoute = readFileSync('src/app/api/requests/[id]/route.ts', 'utf8');
const listRoute = readFileSync('src/app/api/requests/route.ts', 'utf8');

describe('request route regression guards', () => {
  it('leaves document signing to the library: no new signature requests, no signed upload here', () => {
    expect(listRoute).not.toContain('document_signature');
    expect(listRoute).toContain("VALUES($1,'manual_request'");
    expect(updateRoute).not.toContain('form.get("signed_file")');
    expect(updateRoute).not.toContain('signed_file_data=');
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
