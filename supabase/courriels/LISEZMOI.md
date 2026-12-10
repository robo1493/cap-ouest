# Courriels de Supabase (bilingues, v2.96)

À coller dans Supabase › Authentication › Emails › Templates (un modèle par fichier).
Sujet à mettre dans « Subject heading », contenu du fichier dans « Message body » (source).

- confirmation.html — Sujet / Subject : Votre code CapRoute RV / Your CapRoute RV code
- magic_link.html — Sujet / Subject : Votre code CapRoute RV / Your CapRoute RV code
- recovery.html — Sujet / Subject : Nouveau mot de passe CapRoute RV / CapRoute RV password reset
- invite.html — Sujet / Subject : Invitation à CapRoute RV / You are invited to CapRoute RV
- email_change.html — Sujet / Subject : Confirmez votre nouveau courriel / Confirm your new email

Correspondance des onglets Supabase :
- Confirm signup → confirmation.html
- Invite user → invite.html
- Magic Link → magic_link.html
- Change Email Address → email_change.html
- Reset Password → recovery.html

{{ .Token }} = code à 6 chiffres (Authentication › Providers › Email : « Email OTP Length » = 6).
Expéditeur : SMTP Resend (smtp.resend.com, port 465, utilisateur « resend », mot de passe = clé API Resend saisie
par l'utilisateur dans Supabase seulement, jamais dans ce dépôt), noreply@caprouterv.com, nom « CapRoute RV ».
Ensuite : EMAIL_CODE = true dans js/main.js (var EMAIL_CODE).
