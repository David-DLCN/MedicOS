-- Datos ficticios para las pruebas de base de datos. Dos consultorios:
--   A: Monterrey (America/Monterrey), médico sin publicar.
--   B: Tijuana (America/Tijuana), médico publicado.
-- Más un usuario C sin consultorio (para probar el alta).
-- Los UUID son fijos y legibles: a = consultorio A, b = consultorio B.

insert into auth.users (id, email) values
  ('a0000000-0000-4000-8000-0000000000a1', 'medico.a@ejemplo.test'),
  ('b0000000-0000-4000-8000-0000000000b1', 'medico.b@ejemplo.test'),
  ('c0000000-0000-4000-8000-0000000000c1', 'nuevo.c@ejemplo.test');

insert into public.clinics (id, name, city, address, time_zone) values
  ('a0000000-0000-4000-8000-000000000001', 'Consultorio Ficticio Norte', 'Monterrey', 'Calle Uno 100', 'America/Monterrey'),
  ('b0000000-0000-4000-8000-000000000001', 'Consultorio Ficticio Frontera', 'Tijuana', 'Calle Dos 200', 'America/Tijuana');

insert into public.doctors (id, user_id, clinic_id, full_name, title, specialty, email, phone, slug, published, billing_rfc) values
  ('a0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-0000000000a1', 'a0000000-0000-4000-8000-000000000001',
   'Ana Prueba Alfa', 'Dra.', 'Medicina interna', 'medico.a@ejemplo.test', '+528100000001', 'dra-ana-prueba', false, 'XAXX010101000'),
  ('b0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-0000000000b1', 'b0000000-0000-4000-8000-000000000001',
   'Beto Prueba Beta', 'Dr.', 'Pediatría', 'medico.b@ejemplo.test', '+526640000002', 'dr-beto-prueba', true, 'XAXX010101001');

insert into public.consultation_types (id, doctor_id, name, duration_minutes, price_amount, modality) values
  ('a0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000002', 'Consulta A general', 30, 90000, 'in_person'),
  ('a0000000-0000-4000-8000-000000000103', 'a0000000-0000-4000-8000-000000000002', 'Teleconsulta A', 30, 80000, 'video'),
  ('b0000000-0000-4000-8000-000000000003', 'b0000000-0000-4000-8000-000000000002', 'Consulta B general', 30, 100000, 'in_person'),
  ('b0000000-0000-4000-8000-000000000103', 'b0000000-0000-4000-8000-000000000002', 'Teleconsulta B', 30, 85000, 'video');

insert into public.patients (id, doctor_id, first_name, last_name, date_of_birth, email, phone) values
  ('a0000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000002', 'Paciente', 'Uno Alfa', '1980-05-10', 'p1a@ejemplo.test', '+528111111111'),
  ('a0000000-0000-4000-8000-000000000104', 'a0000000-0000-4000-8000-000000000002', 'Paciente', 'Dos Alfa', '1992-11-02', 'p2a@ejemplo.test', '+528122222222'),
  ('b0000000-0000-4000-8000-000000000004', 'b0000000-0000-4000-8000-000000000002', 'Paciente', 'Uno Beta', '1975-03-21', 'p1b@ejemplo.test', '+526641111111'),
  ('b0000000-0000-4000-8000-000000000104', 'b0000000-0000-4000-8000-000000000002', 'Paciente', 'Dos Beta', '2015-08-30', 'p2b@ejemplo.test', '+526642222222');

insert into public.appointments (id, doctor_id, patient_id, consultation_type_id, starts_at, ends_at, status, channel, booking_token) values
  ('a0000000-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000004',
   'a0000000-0000-4000-8000-000000000003', '2026-01-12 16:00+00', '2026-01-12 16:30+00', 'completed', 'phone', 'a0000000-0000-4000-8000-0000000000f5'),
  ('a0000000-0000-4000-8000-000000000105', 'a0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000104',
   'a0000000-0000-4000-8000-000000000003', '2026-01-13 16:00+00', '2026-01-13 16:30+00', 'scheduled', 'phone', null),
  ('b0000000-0000-4000-8000-000000000005', 'b0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000004',
   'b0000000-0000-4000-8000-000000000003', '2026-01-12 17:00+00', '2026-01-12 17:30+00', 'completed', 'phone', 'b0000000-0000-4000-8000-0000000000f5'),
  ('b0000000-0000-4000-8000-000000000105', 'b0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000104',
   'b0000000-0000-4000-8000-000000000003', '2026-01-13 17:00+00', '2026-01-13 17:30+00', 'scheduled', 'phone', null);

insert into public.transactions (id, doctor_id, appointment_id, patient_id, amount, status, method, invoice_token) values
  ('a0000000-0000-4000-8000-000000000006', 'a0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000005',
   'a0000000-0000-4000-8000-000000000004', 90000, 'paid', 'card', 'a0000000-0000-4000-8000-0000000000e6'),
  ('a0000000-0000-4000-8000-000000000106', 'a0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000105',
   'a0000000-0000-4000-8000-000000000104', 90000, 'pending', 'cash', 'a0000000-0000-4000-8000-0000000000e7'),
  ('b0000000-0000-4000-8000-000000000006', 'b0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000005',
   'b0000000-0000-4000-8000-000000000004', 100000, 'paid', 'card', 'b0000000-0000-4000-8000-0000000000e6'),
  ('b0000000-0000-4000-8000-000000000106', 'b0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000105',
   'b0000000-0000-4000-8000-000000000104', 100000, 'pending', 'cash', 'b0000000-0000-4000-8000-0000000000e7');

insert into public.invoices (id, doctor_id, transaction_id, patient_id, folio, uuid, receiver_rfc, receiver_name,
  receiver_tax_regime, receiver_postal_code, receiver_cfdi_use, receiver_email, subtotal_amount) values
  ('a0000000-0000-4000-8000-000000000007', 'a0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000006',
   'a0000000-0000-4000-8000-000000000004', 'A-0001', 'uuid-ficticio-a', 'XAXX010101000', 'Paciente Uno Alfa', '616', '64000', 'D01', 'p1a@ejemplo.test', 90000),
  ('b0000000-0000-4000-8000-000000000007', 'b0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000006',
   'b0000000-0000-4000-8000-000000000004', 'B-0001', 'uuid-ficticio-b', 'XAXX010101000', 'Paciente Uno Beta', '616', '22000', 'D01', 'p1b@ejemplo.test', 100000);

insert into public.calendar_events (id, doctor_id, external_uid, title, starts_at, ends_at) values
  ('a0000000-0000-4000-8000-000000000008', 'a0000000-0000-4000-8000-000000000002', 'evento-a-1', 'Guardia A', '2026-02-01 14:00+00', '2026-02-01 18:00+00'),
  ('a0000000-0000-4000-8000-000000000108', 'a0000000-0000-4000-8000-000000000002', 'evento-a-2', 'Congreso A', '2026-02-02 14:00+00', '2026-02-02 18:00+00'),
  ('b0000000-0000-4000-8000-000000000008', 'b0000000-0000-4000-8000-000000000002', 'evento-b-1', 'Guardia B', '2026-02-01 15:00+00', '2026-02-01 19:00+00'),
  ('b0000000-0000-4000-8000-000000000108', 'b0000000-0000-4000-8000-000000000002', 'evento-b-2', 'Congreso B', '2026-02-02 15:00+00', '2026-02-02 19:00+00');
