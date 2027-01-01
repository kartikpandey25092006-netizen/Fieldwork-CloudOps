# ─────────────────────────────────────────────────────────────────────────────
# Phase A – Existing PostgreSQL RDS database
# ─────────────────────────────────────────────────────────────────────────────

resource "aws_db_subnet_group" "store_private" {
  name = "${var.project_name}-store-private-db-subnets"
  subnet_ids = [
    aws_subnet.store_private_a.id,
    aws_subnet.store_private_b.id,
  ]

  tags = {
    Name    = "${var.project_name}-store-private-db-subnets"
    Project = var.project_name
  }
}

resource "aws_db_subnet_group" "store_private_vpc" {
  name = "${var.project_name}-store-private-vpc-db-subnets"
  subnet_ids = [
    aws_subnet.store_private_vpc_rds_a.id,
    aws_subnet.store_private_vpc_rds_b.id,
  ]

  tags = {
    Name    = "${var.project_name}-store-private-vpc-db-subnets"
    Project = var.project_name
  }
}

resource "aws_security_group" "store_rds" {
  name        = "${var.project_name}-store-rds-sg"
  description = "Allow PostgreSQL from Store API EC2 instances"
  vpc_id      = data.aws_vpc.default.id

  ingress {
    description = "PostgreSQL from Store API EC2"
    from_port   = 5432
    to_port     = 5432
    protocol    = "tcp"
    security_groups = [
      aws_security_group.store_api_ec2.id,
      aws_security_group.web_server.id,
    ]
  }

  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }

  tags = {
    Name    = "${var.project_name}-store-rds-sg"
    Project = var.project_name
  }
}

resource "aws_security_group" "store_rds_private_vpc" {
  name        = "${var.project_name}-store-rds-private-vpc-sg"
  description = "Allow PostgreSQL from Store API EC2 and legacy SSM tunnel"
  vpc_id      = aws_vpc.store_private.id

  ingress {
    description = "PostgreSQL from default VPC Store API subnets"
    from_port   = 5432
    to_port     = 5432
    protocol    = "tcp"
    cidr_blocks = [
      "172.31.128.0/20",
      "172.31.144.0/20",
    ]
  }

  dynamic "ingress" {
    for_each = var.legacy_ec2_private_ip == "" ? [] : [var.legacy_ec2_private_ip]
    content {
      description = "Legacy EC2 SSM tunnel"
      from_port   = 5432
      to_port     = 5432
      protocol    = "tcp"
      cidr_blocks = ["${ingress.value}/32"]
    }
  }

  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }

  tags = {
    Name    = "${var.project_name}-store-rds-private-vpc-sg"
    Project = var.project_name
  }
}

resource "aws_db_instance" "store_private" {
  identifier = "fieldwork-store-db-private"

  allocated_storage = 20
  storage_type      = "gp3"
  engine            = "postgres"
  engine_version    = "18.3"
  instance_class    = "db.t4g.micro"

  db_name             = "fieldwork_store"
  username            = "fieldwork_admin"
  snapshot_identifier = var.store_db_snapshot_identifier

  publicly_accessible    = false
  multi_az               = false
  db_subnet_group_name   = aws_db_subnet_group.store_private_vpc.name
  vpc_security_group_ids = [aws_security_group.store_rds_private_vpc.id]

  storage_encrypted          = true
  backup_retention_period    = 1
  deletion_protection        = true
  skip_final_snapshot        = true
  apply_immediately          = true
  auto_minor_version_upgrade = true

  tags = {
    Name    = "fieldwork-store-db-private"
    Project = var.project_name
  }
}

resource "aws_secretsmanager_secret" "store_db" {
  name = "${var.project_name}-store-db-credentials"

  tags = {
    Project = var.project_name
  }
}

resource "aws_secretsmanager_secret_version" "store_db" {
  secret_id = aws_secretsmanager_secret.store_db.id
  secret_string = jsonencode({
    username = "fieldwork_admin"
    password = "CHANGE_ME"
  })

  lifecycle {
    ignore_changes = [secret_string]
  }
}
