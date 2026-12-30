package db

import (
	"context"
	"database/sql"
	"fmt"

	"github.com/MahjongRepository/ronin/backend/internal/database"
)

func MaintenanceMode(ctx context.Context, conn *database.DB) (bool, error) {
	var enabled bool
	err := conn.QueryRowContext(ctx, "SELECT maintenance_mode FROM ronin_settings WHERE id = 1").Scan(&enabled)
	if err != nil {
		return false, fmt.Errorf("read maintenance mode: %w", err)
	}

	return enabled, nil
}

func SetMaintenanceMode(ctx context.Context, conn *database.DB, enabled bool) error {
	return conn.Write(ctx, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, "UPDATE ronin_settings SET maintenance_mode = ? WHERE id = 1", enabled)
		if err != nil {
			return fmt.Errorf("set maintenance mode: %w", err)
		}

		return nil
	})
}
