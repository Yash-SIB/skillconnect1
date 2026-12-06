CREATE TABLE employee_profiles (
    user_id uuid PRIMARY KEY REFERENCES users(id),
    availability text NOT NULL DEFAULT 'active' CHECK (availability IN ('active', 'away')),
    custom_status text CHECK (length(custom_status) BETWEEN 1 AND 120),
    phone text CHECK (phone ~ '^[+][1-9][0-9]{6,14}$'),
    biography text CHECK (length(biography) BETWEEN 1 AND 500),
    timezone text CHECK (length(timezone) BETWEEN 1 AND 100),
    notifications_paused_until timestamptz
);

