CREATE TABLE `driver_push_subscriptions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`driver_id` integer NOT NULL,
	`endpoint` text NOT NULL,
	`p256dh` text NOT NULL,
	`auth` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`driver_id`) REFERENCES `drivers`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `driver_push_endpoint_idx` ON `driver_push_subscriptions` (`endpoint`);--> statement-breakpoint
CREATE INDEX `driver_push_driver_idx` ON `driver_push_subscriptions` (`driver_id`);