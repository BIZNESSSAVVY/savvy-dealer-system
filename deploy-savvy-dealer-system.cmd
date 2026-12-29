@echo off
setlocal
cd /d "%~dp0"

if not exist "functions\\.env" (
  echo Missing functions\\.env.
  echo Copy functions\\.env.example to functions\\.env and add the required service credentials first.
  exit /b 1
)

echo Deploying Savvy Dealer System to Firebase project savvy-dealer-platform...
firebase deploy --project savvy-dealer-platform --only functions,firestore:rules,storage
if errorlevel 1 (
  echo Deployment failed. Review the Firebase CLI output above.
  exit /b 1
)

echo Deployment completed.
