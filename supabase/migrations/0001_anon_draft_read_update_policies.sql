-- Anonymous application flow: allow the browser (anon role) to READ and
-- UPDATE in-progress drafts and their answers. Drafts are keyed by an
-- unguessable UUID held client-side. Access is scoped to draft=true rows
-- with user_id IS NULL (or the authed owner). The MOMENT an application is
-- submitted (draft=false) anon access ends — only the authenticated owner
-- (via /portal magic link) or admins can read it.
--
-- STATUS: pending apply to the Accqui_hiring project (kslhjgbvivxtgbeikpsr).
-- Apply via the Supabase SQL editor or `supabase db push`.

create policy "anon read own in-progress draft"
  on public.applicants for select to anon
  using (draft = true and user_id is null);

drop policy if exists "applicant updates their draft" on public.applicants;
create policy "update in-progress draft"
  on public.applicants for update to anon, authenticated
  using (draft = true and (user_id is null or user_id = auth.uid()))
  with check (user_id is null or user_id = auth.uid());

create policy "anon read in-progress draft answers"
  on public.candidate_answers for select to anon
  using (
    applicant_id in (
      select id from public.applicants where draft = true and user_id is null
    )
  );

drop policy if exists "applicant updates own answers" on public.candidate_answers;
create policy "update in-progress draft answers"
  on public.candidate_answers for update to anon, authenticated
  using (
    applicant_id in (
      select id from public.applicants
      where draft = true and (user_id is null or user_id = auth.uid())
    )
  )
  with check (
    applicant_id in (
      select id from public.applicants
      where draft = true and (user_id is null or user_id = auth.uid())
    )
  );
