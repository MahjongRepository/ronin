package db

import (
	"context"
	"database/sql"
	"fmt"
)

func MaintenanceMode(ctx context.Context, conn *sql.DB) (bool, error) {
	var enabled bool
	err := conn.QueryRowContext(ctx, "SELECT maintenance_mode FROM ronin_settings WHERE id = 1").Scan(&enabled)
	if err != nil {
		return false, fmt.Errorf("read maintenance mode: %w", err)
	}

	return enabled, nil
}
