@echo off
setlocal
cd /d "%~dp0"

if not exist "functions\.env" (
  echo Missing functions\.env.
  echo Copy functions\.env.example to functions\.env and configure production provider credentials first.
  exit /b 1
)

for %%V in (TELNYX_API_KEY TELNYX_FROM_NUMBER RESEND_API_KEY RESEND_FROM_EMAIL R2_ACCOUNT_ID R2_BUCKET_NAME R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY R2_PUBLIC_BASE_URL APP_BASE_URL) do (
  findstr /r /c:"^%%V=." "functions\.env" >nul
  if errorlevel 1 (
    echo Missing or empty %%V in functions\.env.
    exit /b 1
  )
)

echo Deploying Savvy Dealer System to Firebase project savvy-dealer-platform...
firebase deploy --project savvy-dealer-platform --only functions,firestore:rules
if errorlevel 1 (
  echo Deployment failed. Review the Firebase CLI output above.
  exit /b 1
)

echo Deployment completed.
