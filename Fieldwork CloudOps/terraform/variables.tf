# ─────────────────────────────────────────────────────────────────────────────
# Input Variables
# ─────────────────────────────────────────────────────────────────────────────

variable "aws_region" {
  description = "AWS region to deploy into."
  type        = string
  default     = "us-east-1"
}

variable "project_name" {
  description = "Prefix applied to all resource names for easy identification."
  type        = string
  default     = "self-healing"
}

variable "instance_type" {
  description = "EC2 instance type for the demo web server. Review current account and regional pricing before deployment."
  type        = string
  default     = "t3.micro"
}

variable "cpu_threshold" {
  description = "CPU utilisation percentage that triggers the alarm."
  type        = number
  default     = 75
}

variable "alarm_evaluation_periods" {
  description = "Number of consecutive periods the threshold must be breached."
  type        = number
  default     = 1
}

variable "alarm_period_seconds" {
  description = "Length of each evaluation period in seconds."
  type        = number
  default     = 300
}

variable "alert_email" {
  description = "Email address for operational alerts (alarm notifications, Lambda errors). Leave empty to skip email alerts."
  type        = string
  default     = ""
}

variable "discord_webhook_url" {
  description = "Discord Webhook URL for ChatOps alerts. Leave empty to skip."
  type        = string
  default     = ""
}

variable "store_api_instance_type" {
  description = "EC2 instance type for Store API Auto Scaling."
  type        = string
  default     = "t3.micro"
}

variable "store_api_desired_capacity" {
  description = "Desired Store API Auto Scaling capacity."
  type        = number
  default     = 0
}

variable "store_api_min_size" {
  description = "Minimum Store API Auto Scaling capacity."
  type        = number
  default     = 0
}

variable "store_api_max_size" {
  description = "Maximum Store API Auto Scaling capacity."
  type        = number
  default     = 4
}

variable "store_api_certificate_arn" {
  description = "Optional ACM certificate ARN for HTTPS ALB listener."
  type        = string
  default     = ""
}

variable "store_db_snapshot_identifier" {
  description = "RDS snapshot identifier used to restore the private fieldwork-store-db."
  type        = string
}

variable "legacy_ec2_private_ip" {
  description = "Private IP of the existing EC2 instance used for local SSM tunnel access."
  type        = string
  default     = "172.31.43.14"
}
