CREATE TABLE "ProviderCredential" (
    "provider" TEXT NOT NULL,
    "sealed" BYTEA NOT NULL,
    CONSTRAINT "ProviderCredential_pkey" PRIMARY KEY ("provider")
);
