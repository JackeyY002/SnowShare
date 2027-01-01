CREATE TABLE `shared_trips` (
	`id` text PRIMARY KEY NOT NULL,
	`owner` text NOT NULL,
	`editor` text NOT NULL,
	`revision` integer NOT NULL,
	`body` text NOT NULL,
	`modified` integer NOT NULL
);
